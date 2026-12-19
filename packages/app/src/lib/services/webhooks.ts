import { createId } from "../crypto";
import {
	type CreateWebhookEndpointInput,
	createWebhookEndpointSchema,
	type UpdateWebhookEndpointInput,
	updateWebhookEndpointSchema,
} from "../domain/schemas";
import {
	type Actor,
	type PublicWebhookEndpoint,
	WEBHOOK_TEST_EVENT,
	type WebhookDelivery,
	type WebhookDeliveryState,
	type WebhookEndpoint,
	type WebhookEventType,
	type WebhookFailure,
} from "../domain/types";
import {
	ConflictError,
	errorMessage,
	NotFoundError,
	ValidationError,
} from "../errors";
import {
	createWebhookSecret,
	webhookHeaders,
} from "../notifications/standard-webhooks";
import { eventBody } from "../notifications/webhook-events";
import type { WebhookResponse } from "../notifications/webhook-request";
import { SecretBox } from "../secrets";
import {
	authorRef,
	iso,
	parse,
	requirePermission,
	type ServiceContext,
} from "./context";
import type { NotificationSettingsService } from "./notification-settings";

export const WEBHOOK_ENDPOINT_CHANGED =
	"Somebody else changed the webhook endpoint. Reload the page.";
export const MAX_WEBHOOK_ENDPOINTS = 20;
export const WEBHOOK_LIMIT_REACHED = `You can add a maximum of ${MAX_WEBHOOK_ENDPOINTS} webhook endpoints.`;
export const WEBHOOK_URL_PRIVATE =
	"The URL leads to a private network address. Use a public URL, or allow private network addresses on the webhook channel.";
export const WEBHOOK_DELIVERY_NOT_FAILED =
	"You can send a delivery again only after it failed.";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The wait before each automatic attempt after a failure. With the first
 * attempt, an event gets 7 attempts in approximately 24 hours.
 */
export const WEBHOOK_RETRY_DELAYS_MS = [
	30 * 1000,
	5 * MINUTE,
	30 * MINUTE,
	2 * HOUR,
	6 * HOUR,
	15 * HOUR,
] as const;
/** The server disables an endpoint when its events fail for this time. */
export const WEBHOOK_DISABLE_AFTER_MS = 5 * DAY;
/** The old secret also signs requests for this time after a rotation. */
export const WEBHOOK_ROTATION_OVERLAP_MS = DAY;
export const WEBHOOK_LOG_PAGE_SIZE = 50;

const SEND_TIMEOUT_MS = 10_000;
const BATCH = 20;
const SENDING_STALE_MS = 2 * MINUTE;
/** The wait before the next pass after a store failure. */
const FAILURE_PASS_MS = MINUTE;
const SWEEP_INTERVAL_MS = 10_000;
const PRUNE_INTERVAL_MS = HOUR;
const RETENTION_MS = 30 * DAY;
const MAX_WRITE_ATTEMPTS = 5;

const TEST_MESSAGE = "This is a test event from Incident Command.";

/** One page of the delivery log of an endpoint, the newest first. */
export interface WebhookDeliveryLog {
	deliveries: WebhookDelivery[];
	page: number;
	hasMore: boolean;
}

function secretContext(id: string): string {
	return `webhook-endpoint/${id}/secret`;
}

function toPublic(endpoint: WebhookEndpoint): PublicWebhookEndpoint {
	const { secret, previousSecret, version, ...rest } = endpoint;
	return rest;
}

/** The cause of a failed attempt. */
function failureOf(response: WebhookResponse): WebhookFailure {
	if (response.status !== undefined) {
		return "status";
	}
	switch ((response.error as Error).name) {
		case "TimeoutError":
			return "timeout";
		case "PrivateAddressError":
			return "private_address";
		default:
			return "network";
	}
}

function logError(message: string, error: unknown): void {
	console.error(`[webhooks] ${message}: ${errorMessage(error)}`);
}

/**
 * Admin-configured endpoints that get signed events. Each event becomes one
 * stored delivery per endpoint. The server retries a failed delivery with a
 * backoff. There is no scheduler: a timer, the server start and the portal
 * pages send the deliveries that are due.
 */
export class WebhookService {
	private readonly ctx: ServiceContext;
	private readonly notificationSettings: NotificationSettingsService;
	private readonly box: SecretBox;
	private lastSweep = 0;
	private lastPrune = 0;
	private sweepDue = Number.POSITIVE_INFINITY;
	private sweepTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly healthWrites = new Map<string, Promise<void>>();

	constructor(
		ctx: ServiceContext,
		notificationSettings: NotificationSettingsService,
	) {
		this.ctx = ctx;
		this.notificationSettings = notificationSettings;
		this.box = new SecretBox(ctx.config.encryption);
	}

	/** False when no encryption key is set. Then no endpoint can be added. */
	get canStoreSecrets(): boolean {
		return this.box.canEncrypt;
	}

	// ---- endpoints ---------------------------------------------------------------

	async list(actor: Actor): Promise<PublicWebhookEndpoint[]> {
		requirePermission(actor, "webhooks.read");
		void this.sweep();
		const endpoints = await this.ctx.store.find("webhook_endpoints", {
			sort: [{ field: "createdAt" }],
		});
		return endpoints.map(toPublic);
	}

	async get(actor: Actor, id: string): Promise<PublicWebhookEndpoint> {
		requirePermission(actor, "webhooks.read");
		return toPublic(await this.load(id));
	}

	/** Adds an endpoint. The result has the signing secret, in clear text. */
	async create(
		actor: Actor,
		input: CreateWebhookEndpointInput,
	): Promise<{ endpoint: PublicWebhookEndpoint; secret: string }> {
		requirePermission(actor, "webhooks.manage");
		const data = parse(createWebhookEndpointSchema, input);
		if (
			(await this.ctx.store.count("webhook_endpoints")) >= MAX_WEBHOOK_ENDPOINTS
		) {
			throw new ValidationError(WEBHOOK_LIMIT_REACHED);
		}
		await this.checkUrl(data.url);
		const id = createId("whe");
		const secret = createWebhookSecret();
		const now = iso(this.ctx.now());
		const endpoint: WebhookEndpoint = {
			id,
			url: data.url,
			eventTypes: data.eventTypes,
			enabled: data.enabled ?? true,
			secret: this.box.encrypt(secret, secretContext(id)),
			revision: 1,
			version: 1,
			createdBy: authorRef(actor),
			createdAt: now,
			updatedAt: now,
		};
		if (data.description) {
			endpoint.description = data.description;
		}
		await this.ctx.store.insert("webhook_endpoints", endpoint);
		return { endpoint: toPublic(endpoint), secret };
	}

	/**
	 * Changes an endpoint. When a person enables it again, the record of
	 * failures starts again.
	 */
	async update(
		actor: Actor,
		id: string,
		input: UpdateWebhookEndpointInput,
	): Promise<PublicWebhookEndpoint> {
		requirePermission(actor, "webhooks.manage");
		const data = parse(updateWebhookEndpointSchema, input);
		if (data.url !== undefined) {
			await this.checkUrl(data.url);
		}
		const saved = await this.mutate(id, (current) => {
			if (data.revision !== undefined && data.revision !== current.revision) {
				throw new ConflictError(WEBHOOK_ENDPOINT_CHANGED);
			}
			const next: WebhookEndpoint = {
				...current,
				url: data.url ?? current.url,
				eventTypes: data.eventTypes ?? current.eventTypes,
				revision: current.revision + 1,
			};
			if (data.description === null) {
				delete next.description;
			} else if (data.description !== undefined) {
				next.description = data.description;
			}
			// A form sends the switch each time. Only a change of the switch clears the record.
			if (data.enabled !== undefined && data.enabled !== current.enabled) {
				next.enabled = data.enabled;
				delete next.disabledReason;
				delete next.disabledAt;
				if (data.enabled) {
					delete next.failingSince;
				}
			}
			return next;
		});
		return toPublic(saved);
	}

	/** Removes an endpoint and its delivery log. */
	async remove(actor: Actor, id: string): Promise<void> {
		requirePermission(actor, "webhooks.manage");
		if (!(await this.ctx.store.delete("webhook_endpoints", id))) {
			throw new NotFoundError("Webhook endpoint", id);
		}
		await this.ctx.store.deleteMany("webhook_deliveries", {
			where: [{ field: "endpointId", op: "eq", value: id }],
		});
	}

	/** The signing secret, in clear text. */
	async revealSecret(actor: Actor, id: string): Promise<string> {
		requirePermission(actor, "webhooks.secrets");
		const endpoint = await this.load(id);
		return this.box.decrypt(endpoint.secret, secretContext(id));
	}

	/**
	 * Replaces the signing secret. For 24 hours, each request also has a
	 * signature with the old secret, so the receiver has time to change.
	 */
	async rotateSecret(
		actor: Actor,
		id: string,
	): Promise<{ endpoint: PublicWebhookEndpoint; secret: string }> {
		requirePermission(actor, "webhooks.secrets");
		const secret = createWebhookSecret();
		const encrypted = this.box.encrypt(secret, secretContext(id));
		const expires = iso(
			new Date(this.ctx.now().getTime() + WEBHOOK_ROTATION_OVERLAP_MS),
		);
		const saved = await this.mutate(id, (current) => ({
			...current,
			secret: encrypted,
			previousSecret: current.secret,
			previousSecretExpiresAt: expires,
			revision: current.revision + 1,
		}));
		return { endpoint: toPublic(saved), secret };
	}

	// ---- deliveries --------------------------------------------------------------

	/**
	 * Sends a test event and waits for the result. A disabled endpoint also
	 * gets it, so an admin can make sure that the receiver works.
	 */
	async sendTest(actor: Actor, id: string): Promise<WebhookDelivery> {
		requirePermission(actor, "webhooks.manage");
		const endpoint = await this.load(id);
		const now = iso(this.ctx.now());
		const row = await this.ctx.store.insert("webhook_deliveries", {
			id: createId("whd"),
			endpointId: endpoint.id,
			eventType: WEBHOOK_TEST_EVENT,
			body: eventBody(WEBHOOK_TEST_EVENT, now, {
				endpointId: endpoint.id,
				message: TEST_MESSAGE,
			}),
			state: "pending",
			schedule: "once",
			attempts: 0,
			nextAttemptAt: now,
			createdAt: now,
			updatedAt: now,
		});
		await this.deliver(row);
		return this.loadDelivery(row.id);
	}

	/** One page of the delivery log of an endpoint. */
	async deliveries(
		actor: Actor,
		endpointId: string,
		options: { page?: number; state?: WebhookDeliveryState } = {},
	): Promise<WebhookDeliveryLog> {
		requirePermission(actor, "webhooks.read");
		await this.load(endpointId);
		void this.sweep();
		await this.prune();
		const page = Math.max(0, Math.floor(options.page ?? 0));
		const rows = await this.ctx.store.find("webhook_deliveries", {
			where: [
				{ field: "endpointId", op: "eq", value: endpointId },
				...(options.state
					? [{ field: "state", op: "eq" as const, value: options.state }]
					: []),
			],
			sort: [{ field: "createdAt", direction: "desc" }],
			limit: WEBHOOK_LOG_PAGE_SIZE + 1,
			offset: page * WEBHOOK_LOG_PAGE_SIZE,
		});
		return {
			deliveries: rows.slice(0, WEBHOOK_LOG_PAGE_SIZE),
			page,
			hasMore: rows.length > WEBHOOK_LOG_PAGE_SIZE,
		};
	}

	/**
	 * Sends a failed delivery again and waits for the result. The delivery
	 * keeps its id, so the receiver can find a duplicate.
	 */
	async retry(actor: Actor, deliveryId: string): Promise<WebhookDelivery> {
		requirePermission(actor, "webhooks.manage");
		const row = await this.loadDelivery(deliveryId);
		const now = iso(this.ctx.now());
		const reset = await this.ctx.store.update(
			"webhook_deliveries",
			{
				...row,
				state: "pending",
				schedule: "once",
				nextAttemptAt: now,
				updatedAt: now,
			},
			{ where: [{ field: "state", op: "eq", value: "failed" }] },
		);
		if (!reset) {
			throw new ConflictError(WEBHOOK_DELIVERY_NOT_FAILED);
		}
		await this.deliver(reset);
		return this.loadDelivery(deliveryId);
	}

	/**
	 * Records one event for each enabled endpoint that selected it, and sends
	 * it in the background. `build` runs only when an endpoint wants the
	 * event. This method never throws: a failure must not stop the change
	 * that caused the event.
	 */
	async emit(
		type: WebhookEventType,
		build: () => Promise<unknown> | unknown,
	): Promise<void> {
		try {
			const endpoints = (
				await this.ctx.store.find("webhook_endpoints", undefined, {
					consistent: true,
				})
			).filter(
				(endpoint) => endpoint.enabled && endpoint.eventTypes.includes(type),
			);
			if (endpoints.length === 0) {
				return;
			}
			const now = iso(this.ctx.now());
			const body = eventBody(type, now, await build());
			const rows: WebhookDelivery[] = [];
			for (const endpoint of endpoints) {
				rows.push(
					await this.ctx.store.insert("webhook_deliveries", {
						id: createId("whd"),
						endpointId: endpoint.id,
						eventType: type,
						body,
						state: "pending",
						schedule: "auto",
						attempts: 0,
						nextAttemptAt: now,
						createdAt: now,
						updatedAt: now,
					}),
				);
			}
			void Promise.all(rows.map((row) => this.deliver(row)));
			await this.prune();
		} catch (error) {
			logError(`failed to record ${type}`, error);
		}
	}

	/**
	 * Sends the deliveries that are due, and starts again the deliveries that
	 * a stopped server left in progress. A timer runs the next pass when the
	 * next delivery is due. This method never throws.
	 */
	async sweep(): Promise<void> {
		const started = this.ctx.now().getTime();
		if (started - this.lastSweep < SWEEP_INTERVAL_MS) {
			return;
		}
		this.lastSweep = started;
		try {
			await this.recoverStale();
			// One batch in each pass. When more are due, the timer starts the next pass at once.
			const due = await this.ctx.store.find(
				"webhook_deliveries",
				{
					where: [
						{ field: "state", op: "eq", value: "pending" },
						{ field: "nextAttemptAt", op: "lte", value: iso(this.ctx.now()) },
					],
					sort: [{ field: "nextAttemptAt" }],
					limit: BATCH,
				},
				{ consistent: true },
			);
			await Promise.all(due.map((row) => this.deliver(row)));
			this.planSweep(await this.nextDue());
		} catch (error) {
			logError("failed to send the deliveries that are due", error);
			this.arm(this.ctx.now().getTime() + FAILURE_PASS_MS);
		}
	}

	// ---- internals ---------------------------------------------------------------

	/**
	 * The time of the next pass: the next retry, or the time when a delivery
	 * in progress becomes old. A server that stopped during a send leaves
	 * such a delivery.
	 */
	private async nextDue(): Promise<number | undefined> {
		const [pending] = await this.ctx.store.find(
			"webhook_deliveries",
			{
				where: [{ field: "state", op: "eq", value: "pending" }],
				sort: [{ field: "nextAttemptAt" }],
				limit: 1,
			},
			{ consistent: true },
		);
		const [sending] = await this.ctx.store.find(
			"webhook_deliveries",
			{
				where: [{ field: "state", op: "eq", value: "sending" }],
				sort: [{ field: "updatedAt" }],
				limit: 1,
			},
			{ consistent: true },
		);
		const times = [
			...(pending ? [new Date(pending.nextAttemptAt as string).getTime()] : []),
			...(sending
				? [new Date(sending.updatedAt).getTime() + SENDING_STALE_MS]
				: []),
		];
		return times.length > 0 ? Math.min(...times) : undefined;
	}

	/**
	 * Sends one attempt of a pending delivery. A conditional write claims the
	 * delivery first, so two passes cannot send it twice. This method never
	 * throws.
	 */
	private async deliver(row: WebhookDelivery): Promise<void> {
		try {
			const claimed = await this.ctx.store.update(
				"webhook_deliveries",
				{ ...row, state: "sending", updatedAt: iso(this.ctx.now()) },
				{
					where: [
						{ field: "state", op: "eq", value: "pending" },
						{ field: "attempts", op: "eq", value: row.attempts },
					],
				},
			);
			if (!claimed) {
				return;
			}
			const endpoint = await this.ctx.store.get(
				"webhook_endpoints",
				row.endpointId,
				{ consistent: true },
			);
			if (!endpoint) {
				await this.ctx.store.delete("webhook_deliveries", row.id);
				return;
			}
			if (!endpoint.enabled && row.schedule === "auto") {
				await this.close(claimed, { error: "endpoint_disabled" });
				return;
			}
			let secrets: string[];
			try {
				secrets = this.secrets(endpoint);
			} catch (error) {
				logError(`cannot decrypt the secret of ${endpoint.id}`, error);
				await this.close(claimed, { error: "secret" });
				return;
			}
			const attemptAt = this.ctx.now();
			const response = await this.ctx.webhookSender({
				url: endpoint.url,
				body: row.body,
				headers: webhookHeaders(secrets, row.id, attemptAt, row.body),
				allowPrivateNetworks:
					await this.notificationSettings.allowsPrivateWebhooks(),
				timeoutMs: SEND_TIMEOUT_MS,
			});
			const attempts = row.attempts + 1;
			const retry =
				!response.ok &&
				row.schedule === "auto" &&
				attempts <= WEBHOOK_RETRY_DELAYS_MS.length;
			const next: WebhookDelivery = {
				...claimed,
				attempts,
				lastAttemptAt: iso(attemptAt),
				state: response.ok ? "succeeded" : retry ? "pending" : "failed",
				updatedAt: iso(this.ctx.now()),
			};
			delete next.nextAttemptAt;
			delete next.responseStatus;
			delete next.error;
			if (response.status !== undefined) {
				next.responseStatus = response.status;
			}
			if (!response.ok) {
				next.error = failureOf(response);
			}
			if (retry) {
				next.nextAttemptAt = iso(
					new Date(
						this.ctx.now().getTime() +
							(WEBHOOK_RETRY_DELAYS_MS[attempts - 1] as number),
					),
				);
			}
			// The conditions match this claim only. A recovered and claimed again row has more attempts.
			await this.ctx.store.update("webhook_deliveries", next, {
				where: [
					{ field: "state", op: "eq", value: "sending" },
					{ field: "attempts", op: "eq", value: row.attempts },
				],
			});
			if (next.nextAttemptAt) {
				this.arm(new Date(next.nextAttemptAt).getTime());
			}
			// A failed test or manual retry does not count as a failure of the endpoint.
			if (row.schedule === "auto" || response.ok) {
				await this.recordHealth(
					endpoint.id,
					response.ok,
					row.schedule === "auto" && next.state === "failed",
				);
			}
		} catch (error) {
			logError(`failed to deliver ${row.id}`, error);
			this.arm(this.ctx.now().getTime() + FAILURE_PASS_MS);
		}
	}

	/** Ends a claimed delivery without an attempt. */
	private async close(
		row: WebhookDelivery,
		change: { error: WebhookFailure },
	): Promise<void> {
		const next: WebhookDelivery = {
			...row,
			state: "failed",
			error: change.error,
			updatedAt: iso(this.ctx.now()),
		};
		delete next.nextAttemptAt;
		await this.ctx.store.update("webhook_deliveries", next, {
			where: [
				{ field: "state", op: "eq", value: "sending" },
				{ field: "attempts", op: "eq", value: row.attempts },
			],
		});
	}

	/** The secrets that sign a request: the current one, then the old one until it expires. */
	private secrets(endpoint: WebhookEndpoint): string[] {
		const context = secretContext(endpoint.id);
		const secrets = [this.box.decrypt(endpoint.secret, context)];
		if (
			endpoint.previousSecret &&
			(endpoint.previousSecretExpiresAt as string) > iso(this.ctx.now())
		) {
			secrets.push(this.box.decrypt(endpoint.previousSecret, context));
		}
		return secrets;
	}

	/**
	 * Records the result of an attempt on the endpoint. When a delivery uses
	 * all its attempts and the endpoint failed for 5 days, the server
	 * disables the endpoint. The writes for one endpoint run one after the
	 * other, because one change can send many events to one endpoint. This
	 * method never throws.
	 */
	private async recordHealth(
		id: string,
		ok: boolean,
		exhausted: boolean,
	): Promise<void> {
		const previous = this.healthWrites.get(id) ?? Promise.resolve();
		const write = previous
			.then(() => this.writeHealth(id, ok, exhausted))
			.catch((error: unknown) =>
				logError(`failed to record the result for ${id}`, error),
			);
		this.healthWrites.set(id, write);
		await write;
		if (this.healthWrites.get(id) === write) {
			this.healthWrites.delete(id);
		}
	}

	private async writeHealth(
		id: string,
		ok: boolean,
		exhausted: boolean,
	): Promise<void> {
		await this.mutate(id, (current) => {
			const now = this.ctx.now();
			if (ok) {
				const next: WebhookEndpoint = { ...current, lastSuccessAt: iso(now) };
				delete next.failingSince;
				return next;
			}
			const failingSince = current.failingSince ?? iso(now);
			const next: WebhookEndpoint = {
				...current,
				failingSince,
				lastFailureAt: iso(now),
			};
			if (
				exhausted &&
				now.getTime() - new Date(failingSince).getTime() >=
					WEBHOOK_DISABLE_AFTER_MS
			) {
				next.enabled = false;
				next.disabledReason = "failures";
				next.disabledAt = iso(now);
				// A form from before this change must not turn the endpoint on again.
				next.revision = current.revision + 1;
				console.error(
					`[webhooks] disabled ${id}: its events failed since ${failingSince}`,
				);
			}
			return next;
		});
	}

	/** Puts back in the queue each delivery that stayed in progress after a stop. */
	private async recoverStale(): Promise<void> {
		const cutoff = iso(new Date(this.ctx.now().getTime() - SENDING_STALE_MS));
		const stale = await this.ctx.store.find(
			"webhook_deliveries",
			{
				where: [
					{ field: "state", op: "eq", value: "sending" },
					{ field: "updatedAt", op: "lte", value: cutoff },
				],
			},
			{ consistent: true },
		);
		for (const row of stale) {
			const now = iso(this.ctx.now());
			const attempts = row.attempts + 1;
			const next: WebhookDelivery = {
				...row,
				attempts,
				state: "failed",
				error: "interrupted",
				updatedAt: now,
			};
			delete next.responseStatus;
			if (
				row.schedule === "auto" &&
				attempts <= WEBHOOK_RETRY_DELAYS_MS.length
			) {
				next.state = "pending";
				next.nextAttemptAt = now;
			}
			await this.ctx.store.update("webhook_deliveries", next, {
				where: [
					{ field: "state", op: "eq", value: "sending" },
					{ field: "updatedAt", op: "eq", value: row.updatedAt },
				],
			});
		}
	}

	/** Runs a pass at the given time. One timer at a time. */
	private planSweep(due: number | undefined): void {
		if (this.sweepTimer) {
			clearTimeout(this.sweepTimer);
			this.sweepTimer = undefined;
		}
		if (due === undefined) {
			this.sweepDue = Number.POSITIVE_INFINITY;
			return;
		}
		this.sweepDue = due;
		const timer = setTimeout(
			() => {
				this.sweepTimer = undefined;
				// A page request must not cancel this pass.
				this.lastSweep = 0;
				void this.sweep();
			},
			Math.max(0, due - this.ctx.now().getTime()),
		);
		timer.unref?.();
		this.sweepTimer = timer;
	}

	/** Plans a pass at the given time. An earlier timer stays. */
	private arm(due: number): void {
		if (this.sweepTimer && this.sweepDue <= due) {
			return;
		}
		this.planSweep(due);
	}

	/** Refuses a private address when the webhook channel does not allow it. */
	private async checkUrl(url: string): Promise<void> {
		if (await this.notificationSettings.allowsPrivateWebhooks()) {
			return;
		}
		// The module loads undici. Load it only when an admin saves a URL.
		const { assertPublicUrl } = await import(
			"../notifications/private-network"
		);
		try {
			assertPublicUrl(url);
		} catch {
			throw new ValidationError(WEBHOOK_URL_PRIVATE);
		}
	}

	private async load(id: string): Promise<WebhookEndpoint> {
		const endpoint = await this.ctx.store.get("webhook_endpoints", id, {
			consistent: true,
		});
		if (!endpoint) {
			throw new NotFoundError("Webhook endpoint", id);
		}
		return endpoint;
	}

	private async loadDelivery(id: string): Promise<WebhookDelivery> {
		const row = await this.ctx.store.get("webhook_deliveries", id, {
			consistent: true,
		});
		if (!row) {
			throw new NotFoundError("Webhook delivery", id);
		}
		return row;
	}

	/**
	 * Applies a change if nobody else wrote the endpoint meanwhile, else
	 * tries again on the latest version. Each write also encrypts the
	 * secrets again when an old key encrypted them.
	 */
	private async mutate(
		id: string,
		change: (current: WebhookEndpoint) => WebhookEndpoint,
	): Promise<WebhookEndpoint> {
		for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
			const current = await this.load(id);
			const next: WebhookEndpoint = {
				...change(current),
				version: current.version + 1,
				updatedAt: iso(this.ctx.now()),
			};
			next.secret = this.box.rotate(next.secret, secretContext(id));
			if (
				next.previousSecret &&
				(next.previousSecretExpiresAt as string) <= next.updatedAt
			) {
				// The old secret does not sign any more. Do not keep it.
				delete next.previousSecret;
				delete next.previousSecretExpiresAt;
			} else if (next.previousSecret) {
				next.previousSecret = this.box.rotate(
					next.previousSecret,
					secretContext(id),
				);
			}
			const saved = await this.ctx.store.update("webhook_endpoints", next, {
				where: [{ field: "version", op: "eq", value: current.version }],
			});
			if (saved) {
				return saved;
			}
		}
		throw new ConflictError(WEBHOOK_ENDPOINT_CHANGED);
	}

	private async prune(): Promise<void> {
		const now = this.ctx.now().getTime();
		if (now - this.lastPrune < PRUNE_INTERVAL_MS) {
			return;
		}
		this.lastPrune = now;
		await this.ctx.store.deleteMany("webhook_deliveries", {
			where: [
				{
					field: "createdAt",
					op: "lt",
					value: iso(new Date(now - RETENTION_MS)),
				},
			],
		});
	}
}
