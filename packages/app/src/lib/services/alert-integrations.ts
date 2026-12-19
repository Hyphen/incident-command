import { createPublicKey } from "node:crypto";
import { createId, createSecret, safeEqual, sha256 } from "../crypto";
import {
	type CreateAlertIntegrationInput,
	createAlertIntegrationSchema,
	type UpdateAlertIntegrationInput,
	updateAlertIntegrationSchema,
} from "../domain/schemas";
import type {
	Actor,
	AlertIntegration,
	InboundRejection,
	PublicAlertIntegration,
} from "../domain/types";
import {
	ConflictError,
	errorMessage,
	NotFoundError,
	ValidationError,
} from "../errors";
import { SecretBox } from "../secrets";
import {
	authorRef,
	iso,
	parse,
	requirePermission,
	type ServiceContext,
} from "./context";

export const MAX_ALERT_INTEGRATIONS = 5;
export const ALERT_INTEGRATION_CHANGED =
	"Somebody else changed the email provider. Reload the page.";
export const ALERT_INTEGRATION_LIMIT_REACHED = `You can add a maximum of ${MAX_ALERT_INTEGRATIONS} email providers.`;
export const ALERT_INTEGRATION_IN_USE =
	"An alert source uses this email provider. Move or delete the source first.";
export const ALERT_PUBLIC_KEY_INVALID =
	"The public key is not a valid elliptic curve key. Paste the public key of the SendGrid security policy.";

const SECRET_FIELDS = ["apiKey", "signingSecret"] as const;
type SecretField = (typeof SECRET_FIELDS)[number];
const MAX_WRITE_ATTEMPTS = 5;
/** The status writes of the ingestion happen once a minute at most. */
const NOTE_INTERVAL_MS = 60 * 1000;

function secretContext(id: string, field: string): string {
	return `alert-integration/${id}/${field}`;
}

/** Throws when the value is not a public key that Node can use for ECDSA. */
function checkPublicKey(value: string): void {
	try {
		const key = createPublicKey({
			key: Buffer.from(value, "base64"),
			format: "der",
			type: "spki",
		});
		if (key.asymmetricKeyType === "ec") {
			return;
		}
	} catch {
		// Fall through to the error below.
	}
	throw new ValidationError(ALERT_PUBLIC_KEY_INVALID);
}

/**
 * Connections to the email providers that send inbound email to the alert
 * route. The route URL has a secret key. The store keeps only its hash.
 */
export class AlertIntegrationService {
	private readonly ctx: ServiceContext;
	private readonly box: SecretBox;
	private readonly lastNote = new Map<string, number>();

	constructor(ctx: ServiceContext) {
		this.ctx = ctx;
		this.box = new SecretBox(ctx.config.encryption);
	}

	/** False when no encryption key is set. Then no Resend integration can be added. */
	get canStoreSecrets(): boolean {
		return this.box.canEncrypt;
	}

	async list(actor: Actor): Promise<PublicAlertIntegration[]> {
		requirePermission(actor, "alerts.sources.read");
		const rows = await this.ctx.store.find("alert_integrations", {
			sort: [{ field: "createdAt" }],
		});
		return rows.map((row) => this.toPublic(row));
	}

	async get(actor: Actor, id: string): Promise<PublicAlertIntegration> {
		requirePermission(actor, "alerts.sources.read");
		return this.toPublic(await this.load(id));
	}

	/** Adds an integration. The result has the route key, in clear text, one time. */
	async create(
		actor: Actor,
		input: CreateAlertIntegrationInput,
	): Promise<{ integration: PublicAlertIntegration; urlKey: string }> {
		requirePermission(actor, "alerts.integrations");
		const data = parse(createAlertIntegrationSchema, input);
		if (
			(await this.ctx.store.count("alert_integrations")) >=
			MAX_ALERT_INTEGRATIONS
		) {
			throw new ValidationError(ALERT_INTEGRATION_LIMIT_REACHED);
		}
		const id = createId("ain");
		const urlKey = createSecret(24);
		const options: Record<string, string> = {};
		const secrets: Record<string, string> = {};
		if (data.provider === "sendgrid" && data.publicKey) {
			checkPublicKey(data.publicKey);
			options.publicKey = data.publicKey;
		} else if (data.provider === "ses") {
			options.topicArn = data.topicArn;
		} else if (data.provider === "resend") {
			secrets.apiKey = this.box.encrypt(
				data.apiKey,
				secretContext(id, "apiKey"),
			);
			secrets.signingSecret = this.box.encrypt(
				data.signingSecret,
				secretContext(id, "signingSecret"),
			);
		}
		const now = iso(this.ctx.now());
		const integration: AlertIntegration = {
			id,
			provider: data.provider,
			name: data.name,
			domain: data.domain,
			enabled: true,
			urlKeyHash: sha256(urlKey),
			options,
			secrets,
			revision: 1,
			version: 1,
			createdBy: authorRef(actor),
			createdAt: now,
			updatedAt: now,
		};
		await this.ctx.store.insert("alert_integrations", integration);
		return { integration: this.toPublic(integration), urlKey };
	}

	/** Changes an integration. A field that does not apply to the provider is refused. */
	async update(
		actor: Actor,
		id: string,
		input: UpdateAlertIntegrationInput,
	): Promise<PublicAlertIntegration> {
		requirePermission(actor, "alerts.integrations");
		const data = parse(updateAlertIntegrationSchema, input);
		if (data.publicKey) {
			checkPublicKey(data.publicKey);
		}
		const encrypted: Partial<Record<SecretField, string>> = {};
		for (const field of SECRET_FIELDS) {
			const value = data[field];
			if (value) {
				encrypted[field] = this.box.encrypt(value, secretContext(id, field));
			}
		}
		const saved = await this.mutate(id, (current) => {
			if (data.revision !== undefined && data.revision !== current.revision) {
				throw new ConflictError(ALERT_INTEGRATION_CHANGED);
			}
			const provider = current.provider;
			const misplaced =
				(data.publicKey !== undefined && provider !== "sendgrid") ||
				(data.topicArn !== undefined && provider !== "ses") ||
				(Object.keys(encrypted).length > 0 && provider !== "resend");
			if (misplaced) {
				throw new ValidationError(
					"A field in the request does not apply to this email provider.",
				);
			}
			const next: AlertIntegration = {
				...current,
				name: data.name ?? current.name,
				domain: data.domain ?? current.domain,
				enabled: data.enabled ?? current.enabled,
				options: { ...current.options },
				secrets: { ...current.secrets, ...encrypted },
				revision: current.revision + 1,
			};
			if (data.publicKey === "") {
				delete next.options.publicKey;
			} else if (data.publicKey) {
				next.options.publicKey = data.publicKey;
			}
			if (data.topicArn && data.topicArn !== current.options.topicArn) {
				next.options.topicArn = data.topicArn;
				// A new topic needs a new subscription.
				delete next.confirmedAt;
			}
			return next;
		});
		return this.toPublic(saved);
	}

	/** Replaces the route key. The old URL stops at once. */
	async regenerateUrlKey(
		actor: Actor,
		id: string,
	): Promise<{ integration: PublicAlertIntegration; urlKey: string }> {
		requirePermission(actor, "alerts.integrations");
		const urlKey = createSecret(24);
		const saved = await this.mutate(id, (current) => ({
			...current,
			urlKeyHash: sha256(urlKey),
			revision: current.revision + 1,
		}));
		return { integration: this.toPublic(saved), urlKey };
	}

	async remove(actor: Actor, id: string): Promise<void> {
		requirePermission(actor, "alerts.integrations");
		await this.load(id);
		const used = await this.ctx.store.count("alert_sources", {
			where: [{ field: "integrationId", op: "eq", value: id }],
		});
		if (used > 0) {
			throw new ConflictError(ALERT_INTEGRATION_IN_USE);
		}
		await this.ctx.store.delete("alert_integrations", id);
	}

	// ---- ingestion (no actor) ------------------------------------------------------

	/**
	 * The integration of a route request, when the route key matches. The
	 * comparison uses hashes of equal length in constant time.
	 */
	async authenticate(
		id: string,
		urlKey: string,
	): Promise<AlertIntegration | undefined> {
		if (!/^ain_[0-9a-z]{16}$/.test(id)) {
			return undefined;
		}
		const integration = await this.ctx.store.get("alert_integrations", id, {
			consistent: true,
		});
		if (!integration || !safeEqual(sha256(urlKey), integration.urlKeyHash)) {
			return undefined;
		}
		return integration;
	}

	/** The secrets of an integration in clear text. Throws when one does not decrypt. */
	decrypt(integration: AlertIntegration): Record<string, string> {
		const values: Record<string, string> = {};
		for (const [field, value] of Object.entries(integration.secrets)) {
			values[field] = this.box.decrypt(
				value,
				secretContext(integration.id, field),
			);
		}
		return values;
	}

	/** Records an accepted request. One write each minute at most. */
	async noteReceived(id: string): Promise<void> {
		await this.note(id, "received", (current, now) => ({
			...current,
			lastReceivedAt: now,
		}));
	}

	/** Records a refused request. One write each minute at most. */
	async noteRejected(id: string, reason: InboundRejection): Promise<void> {
		await this.note(id, `rejected:${reason}`, (current, now) => ({
			...current,
			lastRejectedAt: now,
			lastRejection: reason,
		}));
	}

	/** Records the state of the SNS subscription. */
	async setConfirmed(id: string, confirmed: boolean): Promise<void> {
		await this.mutate(id, (current) => {
			const next = { ...current };
			if (confirmed) {
				next.confirmedAt = iso(this.ctx.now());
			} else {
				delete next.confirmedAt;
			}
			return next;
		});
	}

	// ---- internals -------------------------------------------------------------------

	private async note(
		id: string,
		kind: string,
		change: (current: AlertIntegration, now: string) => AlertIntegration,
	): Promise<void> {
		const key = `${id}:${kind}`;
		const now = this.ctx.now().getTime();
		if (now - (this.lastNote.get(key) ?? 0) < NOTE_INTERVAL_MS) {
			return;
		}
		this.lastNote.set(key, now);
		try {
			await this.mutate(id, (current) => change(current, iso(new Date(now))));
		} catch (error) {
			console.error(
				`[alerts] failed to record the state of ${id}: ${errorMessage(error)}`,
			);
		}
	}

	private toPublic(integration: AlertIntegration): PublicAlertIntegration {
		const { urlKeyHash, secrets, version, ...rest } = integration;
		let credentialsReadable = true;
		try {
			this.decrypt(integration);
		} catch {
			credentialsReadable = false;
		}
		return {
			...rest,
			options: { ...rest.options },
			savedSecrets: Object.keys(secrets),
			credentialsReadable,
		};
	}

	private async load(id: string): Promise<AlertIntegration> {
		const integration = await this.ctx.store.get("alert_integrations", id, {
			consistent: true,
		});
		if (!integration) {
			throw new NotFoundError("Email provider", id);
		}
		return integration;
	}

	private async mutate(
		id: string,
		change: (current: AlertIntegration) => AlertIntegration,
	): Promise<AlertIntegration> {
		for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
			const current = await this.load(id);
			const next: AlertIntegration = {
				...change(current),
				version: current.version + 1,
				updatedAt: iso(this.ctx.now()),
			};
			next.secrets = Object.fromEntries(
				Object.entries(next.secrets).map(([field, value]) => [
					field,
					this.box.rotate(value, secretContext(id, field)),
				]),
			);
			const saved = await this.ctx.store.update("alert_integrations", next, {
				where: [{ field: "version", op: "eq", value: current.version }],
			});
			if (saved) {
				return saved;
			}
		}
		throw new ConflictError(ALERT_INTEGRATION_CHANGED);
	}
}
