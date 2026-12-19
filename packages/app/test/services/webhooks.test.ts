import { createHmac } from "node:crypto";
import type {
	WebhookDelivery,
	WebhookEndpoint,
	WebhookEventType,
} from "@/lib/domain/types";
import {
	NotFoundError,
	PermissionDeniedError,
	ValidationError,
} from "@/lib/errors";
import { EncryptionKeyMissingError } from "@/lib/secrets";
import { createServices } from "@/lib/services";
import {
	MAX_WEBHOOK_ENDPOINTS,
	WEBHOOK_DELIVERY_NOT_FAILED,
	WEBHOOK_DISABLE_AFTER_MS,
	WEBHOOK_ENDPOINT_CHANGED,
	WEBHOOK_LIMIT_REACHED,
	WEBHOOK_LOG_PAGE_SIZE,
	WEBHOOK_RETRY_DELAYS_MS,
	WEBHOOK_ROTATION_OVERLAP_MS,
	WEBHOOK_URL_PRIVATE,
} from "@/lib/services/webhooks";
import { MemoryStore } from "@/lib/store/memory";
import type { CollectionName, Doc, UpdateOptions } from "@/lib/store/types";
import {
	ADMIN,
	agentActor,
	createTestContext,
	EDITOR,
	type TestContext,
	VIEWER,
} from "../helpers";

const KEY = "k".repeat(32);
const URL = "https://hooks.example.com/incident";
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

function context(env: Record<string, string> = { ENCRYPTION_KEY: KEY }) {
	return createTestContext({ env });
}

async function endpoint(
	t: TestContext,
	eventTypes: WebhookEventType[] = ["service.status_changed_v1"],
	url = URL,
) {
	return t.services.webhooks.create(ADMIN, { url, eventTypes });
}

async function service(t: TestContext) {
	return t.services.catalog.create(ADMIN, { name: "API" });
}

async function deliveriesOf(t: TestContext, endpointId: string) {
	return t.store.find("webhook_deliveries", {
		where: [{ field: "endpointId", op: "eq", value: endpointId }],
	});
}

async function onlyDelivery(t: TestContext, endpointId: string) {
	const rows = await deliveriesOf(t, endpointId);
	expect(rows).toHaveLength(1);
	return rows[0] as WebhookDelivery;
}

/** Waits until the background send of the delivery has a result. */
async function settled(t: TestContext, endpointId: string) {
	await vi.waitFor(async () => {
		const rows = await deliveriesOf(t, endpointId);
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			expect(row.state).not.toBe("sending");
			if (row.state === "pending") {
				expect(row.attempts).toBeGreaterThan(0);
			}
		}
	});
	return onlyDelivery(t, endpointId);
}

/** Verifies one signature the way a receiver does, without the server code. */
function verify(secret: string, id: string, timestamp: string, body: string) {
	const key = Buffer.from(secret.slice("whsec_".length), "base64");
	return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

/** A memory store that refuses each conditional write of one collection. */
class LockedStore extends MemoryStore {
	locked: CollectionName | undefined;
	override async update<C extends CollectionName>(
		collection: C,
		doc: Doc<C>,
		options?: UpdateOptions,
	): Promise<Doc<C> | undefined> {
		if (collection === this.locked && options?.where) {
			return undefined;
		}
		return super.update(collection, doc, options);
	}
}

describe("WebhookService endpoints", () => {
	it("keeps the signing secret encrypted and out of each view", async () => {
		const t = context();
		const created = await t.services.webhooks.create(ADMIN, {
			url: URL,
			description: "Paging",
			eventTypes: ["incident.created_v1"],
		});
		expect(created.endpoint).toMatchObject({
			url: URL,
			description: "Paging",
			eventTypes: ["incident.created_v1"],
			enabled: true,
			revision: 1,
		});
		expect(created.secret).toMatch(/^whsec_[A-Za-z0-9+/]{32}$/);
		const stored = (await t.store.get(
			"webhook_endpoints",
			created.endpoint.id,
		)) as WebhookEndpoint;
		expect(stored.id).toMatch(/^whe_/);
		expect(stored.secret).not.toContain(created.secret.slice(6));
		for (const view of [
			created.endpoint,
			await t.services.webhooks.get(ADMIN, stored.id),
			...(await t.services.webhooks.list(ADMIN)),
		]) {
			expect(view).not.toHaveProperty("secret");
			expect(view).not.toHaveProperty("previousSecret");
			expect(view).not.toHaveProperty("version");
		}
		await expect(
			t.services.webhooks.revealSecret(ADMIN, stored.id),
		).resolves.toBe(created.secret);
	});

	it("needs an encryption key to add an endpoint", async () => {
		const t = context({});
		expect(t.services.webhooks.canStoreSecrets).toBe(false);
		await expect(endpoint(t)).rejects.toBeInstanceOf(EncryptionKeyMissingError);
		expect(await t.store.count("webhook_endpoints")).toBe(0);
	});

	it("checks the permission of each method", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const reader = agentActor(["webhooks.read"]);
		const manager = agentActor(["webhooks.read", "webhooks.manage"]);
		await expect(t.services.webhooks.list(reader)).resolves.toHaveLength(1);
		await expect(
			t.services.webhooks.create(reader, {
				url: URL,
				eventTypes: ["incident.created_v1"],
			}),
		).rejects.toBeInstanceOf(PermissionDeniedError);
		await expect(
			t.services.webhooks.update(manager, saved.id, { description: "Ops" }),
		).resolves.toMatchObject({ description: "Ops" });
		await expect(
			t.services.webhooks.revealSecret(manager, saved.id),
		).rejects.toBeInstanceOf(PermissionDeniedError);
		for (const person of [EDITOR, VIEWER]) {
			await expect(t.services.webhooks.list(person)).rejects.toBeInstanceOf(
				PermissionDeniedError,
			);
			await expect(
				t.services.webhooks.sendTest(person, saved.id),
			).rejects.toBeInstanceOf(PermissionDeniedError);
		}
	});

	it("validates the input", async () => {
		const t = context();
		for (const input of [
			{ url: "ftp://hooks.example.com", eventTypes: ["incident.created_v1"] },
			{ url: URL, eventTypes: [] },
			{ url: URL, eventTypes: ["incident.created_v1", "incident.created_v1"] },
			{ url: URL, eventTypes: ["webhook.test_v1"] },
		]) {
			await expect(
				t.services.webhooks.create(ADMIN, input as never),
			).rejects.toBeInstanceOf(ValidationError);
		}
	});

	it("accepts a maximum of 20 endpoints", async () => {
		const t = context();
		for (let index = 0; index < MAX_WEBHOOK_ENDPOINTS; index++) {
			await endpoint(t);
		}
		await expect(endpoint(t)).rejects.toThrow(WEBHOOK_LIMIT_REACHED);
	});

	it("refuses a private address unless the webhook channel allows it", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		await expect(
			endpoint(t, undefined, "http://127.0.0.1:8080/hook"),
		).rejects.toThrow(WEBHOOK_URL_PRIVATE);
		await expect(
			t.services.webhooks.update(ADMIN, saved.id, {
				url: "http://10.0.0.5/hook",
			}),
		).rejects.toThrow(WEBHOOK_URL_PRIVATE);
		await t.services.notificationSettings.updateChannel(ADMIN, "webhook", {
			allowPrivateNetworks: true,
		});
		await expect(
			endpoint(t, undefined, "http://127.0.0.1:8080/hook"),
		).resolves.toBeDefined();
		const s = await service(t);
		await t.services.catalog.setStatus(ADMIN, s.id, "major_outage");
		await vi.waitFor(() => expect(t.sender.requests).toHaveLength(2));
		expect(
			t.sender.requests.map((request) => request.allowPrivateNetworks),
		).toEqual([true, true]);
	});

	it("changes an endpoint and refuses a stale form", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const changed = await t.services.webhooks.update(ADMIN, saved.id, {
			revision: saved.revision,
			url: "https://other.example.com/hook",
			description: "Paging",
			eventTypes: ["incident.created_v1", "incident.resolved_v1"],
		});
		expect(changed).toMatchObject({
			url: "https://other.example.com/hook",
			description: "Paging",
			eventTypes: ["incident.created_v1", "incident.resolved_v1"],
			revision: saved.revision + 1,
		});
		await expect(
			t.services.webhooks.update(ADMIN, saved.id, {
				revision: saved.revision,
				description: "Late",
			}),
		).rejects.toThrow(WEBHOOK_ENDPOINT_CHANGED);
		const cleared = await t.services.webhooks.update(ADMIN, saved.id, {
			description: null,
		});
		expect(cleared).not.toHaveProperty("description");
	});

	it("starts the record of failures again when a person enables the endpoint", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const stored = (await t.store.get(
			"webhook_endpoints",
			saved.id,
		)) as WebhookEndpoint;
		await t.store.update("webhook_endpoints", {
			...stored,
			enabled: false,
			disabledReason: "failures",
			disabledAt: "2026-11-01T00:00:00.000Z",
			failingSince: "2026-10-27T00:00:00.000Z",
		});
		// A save that does not change the switch keeps the record.
		const described = await t.services.webhooks.update(ADMIN, saved.id, {
			description: "Paging",
			enabled: false,
		});
		expect(described).toMatchObject({
			enabled: false,
			disabledReason: "failures",
			failingSince: "2026-10-27T00:00:00.000Z",
		});
		const enabled = await t.services.webhooks.update(ADMIN, saved.id, {
			enabled: true,
		});
		expect(enabled.enabled).toBe(true);
		expect(enabled).not.toHaveProperty("disabledReason");
		expect(enabled).not.toHaveProperty("disabledAt");
		expect(enabled).not.toHaveProperty("failingSince");
		const disabled = await t.services.webhooks.update(ADMIN, saved.id, {
			enabled: false,
		});
		expect(disabled.enabled).toBe(false);
		expect(disabled).not.toHaveProperty("disabledReason");
	});

	it("does not overwrite a concurrent write", async () => {
		const store = new LockedStore();
		const t = createTestContext({ env: { ENCRYPTION_KEY: KEY }, store });
		const { endpoint: saved } = await endpoint(t);
		store.locked = "webhook_endpoints";
		await expect(
			t.services.webhooks.update(ADMIN, saved.id, { description: "Ops" }),
		).rejects.toThrow(WEBHOOK_ENDPOINT_CHANGED);
	});

	it("removes an endpoint and its delivery log", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		await t.services.webhooks.sendTest(ADMIN, saved.id);
		await t.services.webhooks.remove(ADMIN, saved.id);
		expect(await t.store.count("webhook_endpoints")).toBe(0);
		expect(await t.store.count("webhook_deliveries")).toBe(0);
		await expect(
			t.services.webhooks.remove(ADMIN, saved.id),
		).rejects.toBeInstanceOf(NotFoundError);
		await expect(
			t.services.webhooks.get(ADMIN, saved.id),
		).rejects.toBeInstanceOf(NotFoundError);
	});

	it("signs with the old secret too for 24 hours after a rotation", async () => {
		const t = context();
		const { endpoint: saved, secret: first } = await endpoint(t);
		const rotated = await t.services.webhooks.rotateSecret(ADMIN, saved.id);
		expect(rotated.secret).not.toBe(first);
		expect(rotated.endpoint.revision).toBe(saved.revision + 1);
		await expect(
			t.services.webhooks.revealSecret(ADMIN, saved.id),
		).resolves.toBe(rotated.secret);

		await t.services.webhooks.sendTest(ADMIN, saved.id);
		const [during] = t.sender.requests;
		const headers = during?.headers as Record<string, string>;
		const id = headers["webhook-id"] as string;
		const timestamp = headers["webhook-timestamp"] as string;
		expect(headers["webhook-signature"]).toBe(
			[
				verify(rotated.secret, id, timestamp, during?.body as string),
				verify(first, id, timestamp, during?.body as string),
			].join(" "),
		);

		t.clock.advance(WEBHOOK_ROTATION_OVERLAP_MS);
		await t.services.webhooks.update(ADMIN, saved.id, { description: "Ops" });
		const stored = await t.store.get("webhook_endpoints", saved.id);
		expect(stored).not.toHaveProperty("previousSecret");
		expect(stored).not.toHaveProperty("previousSecretExpiresAt");
		await t.services.webhooks.sendTest(ADMIN, saved.id);
		const after = t.sender.requests[1]?.headers as Record<string, string>;
		expect(after["webhook-signature"]).toBe(
			verify(
				rotated.secret,
				after["webhook-id"] as string,
				after["webhook-timestamp"] as string,
				t.sender.requests[1]?.body as string,
			),
		);
	});
});

describe("WebhookService deliveries", () => {
	it("sends a signed event to each enabled endpoint that selected it", async () => {
		const t = context();
		const wanted = await endpoint(t);
		const other = await endpoint(t, ["incident.created_v1"]);
		const off = await endpoint(t);
		await t.services.webhooks.update(ADMIN, off.endpoint.id, {
			enabled: false,
		});
		const s = await service(t);
		t.clock.advance(MINUTE);
		await t.services.catalog.setStatus(ADMIN, s.id, "partial_outage");

		const row = await settled(t, wanted.endpoint.id);
		expect(await deliveriesOf(t, other.endpoint.id)).toEqual([]);
		expect(await deliveriesOf(t, off.endpoint.id)).toEqual([]);
		expect(row).toMatchObject({
			eventType: "service.status_changed_v1",
			state: "succeeded",
			attempts: 1,
			responseStatus: 200,
		});
		expect(row.id).toMatch(/^whd_/);
		expect(t.sender.requests).toHaveLength(1);
		const [request] = t.sender.requests;
		expect(request?.url).toBe(URL);
		expect(request?.timeoutMs).toBe(10_000);
		expect(request?.allowPrivateNetworks).toBe(false);
		expect(request?.body).toBe(row.body);
		expect(JSON.parse(row.body)).toEqual({
			type: "service.status_changed_v1",
			timestamp: t.clock.now().toISOString(),
			data: {
				service: {
					id: s.id,
					name: "API",
					group: null,
					status: "partial_outage",
					hidden: false,
				},
				previousStatus: "operational",
				incidentId: null,
				changedAt: t.clock.now().toISOString(),
			},
		});
		const headers = request?.headers as Record<string, string>;
		expect(headers["webhook-id"]).toBe(row.id);
		expect(headers["webhook-timestamp"]).toBe(
			String(Math.floor(t.clock.now().getTime() / 1000)),
		);
		expect(headers["webhook-signature"]).toBe(
			verify(
				wanted.secret,
				row.id,
				headers["webhook-timestamp"] as string,
				row.body,
			),
		);
		const health = await t.services.webhooks.get(ADMIN, wanted.endpoint.id);
		expect(health.lastSuccessAt).toBe(t.clock.now().toISOString());
	});

	it("builds no event when no endpoint wants it", async () => {
		const t = context();
		await endpoint(t, ["incident.created_v1"]);
		const build = vi.fn();
		await t.services.webhooks.emit("service.status_changed_v1", build);
		expect(build).not.toHaveBeenCalled();
		expect(await t.store.count("webhook_deliveries")).toBe(0);
	});

	it("does not stop the change when the event cannot be recorded", async () => {
		const t = context();
		await endpoint(t);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const s = await service(t);
		const insert = t.store.insert.bind(t.store);
		vi.spyOn(t.store, "insert").mockImplementation(async (collection, doc) => {
			if (collection === "webhook_deliveries") {
				throw new Error("disk full");
			}
			return insert(collection, doc);
		});
		await expect(
			t.services.catalog.setStatus(ADMIN, s.id, "major_outage"),
		).resolves.toMatchObject({ status: "major_outage" });
		expect(error).toHaveBeenCalledWith(
			"[webhooks] failed to record service.status_changed_v1: disk full",
		);
	});

	it("retries a failed event 6 times with a backoff, then stops", async () => {
		const t = context();
		const first = await endpoint(t);
		const second = await endpoint(t);
		t.sender.result = { ok: false, status: 503, error: new Error("503") };
		const s = await service(t);
		await t.services.catalog.setStatus(ADMIN, s.id, "major_outage");
		let row = await settled(t, first.endpoint.id);
		for (const delay of WEBHOOK_RETRY_DELAYS_MS) {
			expect(row).toMatchObject({
				state: "pending",
				error: "status",
				responseStatus: 503,
			});
			expect(new Date(row.nextAttemptAt as string).getTime()).toBe(
				t.clock.now().getTime() + delay,
			);
			t.clock.advance(delay);
			await t.services.webhooks.sweep();
			row = await onlyDelivery(t, first.endpoint.id);
		}
		expect(row).toMatchObject({ state: "failed", attempts: 7 });
		expect(row).not.toHaveProperty("nextAttemptAt");
		expect(await onlyDelivery(t, second.endpoint.id)).toMatchObject({
			state: "failed",
			attempts: 7,
		});
		expect(t.sender.requests).toHaveLength(14);
		// Each attempt has the same id, so a receiver can find a duplicate.
		expect(
			new Set(
				t.sender.requests
					.filter((request) => request.url === URL)
					.map((request) => request.headers["webhook-id"]),
			).size,
		).toBe(2);
		const health = await t.services.webhooks.get(ADMIN, first.endpoint.id);
		expect(health.failingSince).toBe(
			new Date(
				t.clock.now().getTime() -
					WEBHOOK_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0),
			).toISOString(),
		);
		expect(health.enabled).toBe(true);

		t.sender.result = { ok: true, status: 204 };
		await t.services.webhooks.retry(ADMIN, row.id);
		const recovered = await t.services.webhooks.get(ADMIN, first.endpoint.id);
		expect(recovered).not.toHaveProperty("failingSince");
	});

	it("sends a retry when its timer fires", async () => {
		vi.useFakeTimers();
		try {
			const t = context();
			const { endpoint: saved } = await endpoint(t);
			t.sender.results = [{ ok: false, error: new Error("ECONNRESET") }];
			const s = await service(t);
			await t.services.catalog.setStatus(ADMIN, s.id, "major_outage");
			await vi.waitFor(async () =>
				expect((await onlyDelivery(t, saved.id)).attempts).toBe(1),
			);
			expect(t.sender.requests).toHaveLength(1);
			const delay = WEBHOOK_RETRY_DELAYS_MS[0];
			t.clock.advance(delay);
			await vi.advanceTimersByTimeAsync(delay);
			await vi.waitFor(async () =>
				expect(await onlyDelivery(t, saved.id)).toMatchObject({
					state: "succeeded",
					attempts: 2,
				}),
			);
		} finally {
			vi.useRealTimers();
		}
	});

	it("records the cause of each failure", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const timeout = new Error("The operation was aborted due to timeout");
		timeout.name = "TimeoutError";
		const blocked = new Error("10.0.0.1 is a private network address");
		blocked.name = "PrivateAddressError";
		const cases = [
			[{ ok: false, status: 410, error: new Error("410") }, "status", 410],
			[{ ok: false, error: timeout }, "timeout", undefined],
			[{ ok: false, error: blocked }, "private_address", undefined],
			[{ ok: false, error: new Error("ECONNREFUSED") }, "network", undefined],
		] as const;
		for (const [result, error, responseStatus] of cases) {
			t.sender.results = [result];
			const row = await t.services.webhooks.sendTest(ADMIN, saved.id);
			expect(row).toMatchObject({ state: "failed", attempts: 1, error });
			expect(row.responseStatus).toBe(responseStatus);
		}
		// A failed test event does not mark the endpoint as failing.
		expect(await t.services.webhooks.get(ADMIN, saved.id)).not.toHaveProperty(
			"failingSince",
		);
	});

	it("disables an endpoint after its events fail for 5 days", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		t.sender.result = { ok: false, status: 500, error: new Error("500") };
		const s = await service(t);
		const statuses = ["major_outage", "operational"] as const;
		let round = 0;
		// Each round is one event that uses all its attempts in approximately 24 hours.
		while ((await t.services.webhooks.get(ADMIN, saved.id)).enabled) {
			await t.services.catalog.setStatus(
				ADMIN,
				s.id,
				statuses[round % 2] as never,
			);
			round += 1;
			await vi.waitFor(async () => {
				const rows = await deliveriesOf(t, saved.id);
				expect(rows).toHaveLength(round);
				expect(rows.every((row) => row.state !== "sending")).toBe(true);
			});
			for (const delay of WEBHOOK_RETRY_DELAYS_MS) {
				t.clock.advance(delay);
				await t.services.webhooks.sweep();
			}
		}
		const disabled = await t.services.webhooks.get(ADMIN, saved.id);
		expect(disabled).toMatchObject({
			enabled: false,
			disabledReason: "failures",
		});
		// A form from before the change gets a conflict.
		expect(disabled.revision).toBe(saved.revision + 1);
		const failedFor =
			new Date(disabled.disabledAt as string).getTime() -
			new Date(disabled.failingSince as string).getTime();
		expect(failedFor).toBeGreaterThanOrEqual(WEBHOOK_DISABLE_AFTER_MS);
		expect(failedFor).toBeLessThan(WEBHOOK_DISABLE_AFTER_MS + DAY);
		expect(error).toHaveBeenCalledWith(
			expect.stringMatching(new RegExp(`^\\[webhooks\\] disabled ${saved.id}`)),
		);

		// A disabled endpoint gets no event, but it gets a test event.
		const requests = t.sender.requests.length;
		await t.services.catalog.setStatus(ADMIN, s.id, "degraded_performance");
		expect(await t.store.count("webhook_deliveries")).toBe(round);
		t.sender.result = { ok: true, status: 200 };
		await expect(
			t.services.webhooks.sendTest(ADMIN, saved.id),
		).resolves.toMatchObject({
			state: "succeeded",
		});
		expect(t.sender.requests).toHaveLength(requests + 1);
		expect((await t.services.webhooks.get(ADMIN, saved.id)).enabled).toBe(
			false,
		);
	});

	it("does not send a waiting event after the endpoint is disabled or removed", async () => {
		const t = context();
		const disabled = await endpoint(t);
		const removed = await endpoint(t);
		t.sender.result = { ok: false, status: 500, error: new Error("500") };
		const s = await service(t);
		await t.services.catalog.setStatus(ADMIN, s.id, "major_outage");
		await settled(t, disabled.endpoint.id);
		await settled(t, removed.endpoint.id);
		await t.services.webhooks.update(ADMIN, disabled.endpoint.id, {
			enabled: false,
		});
		await t.store.delete("webhook_endpoints", removed.endpoint.id);
		t.clock.advance(WEBHOOK_RETRY_DELAYS_MS[0]);
		await t.services.webhooks.sweep();
		expect(t.sender.requests).toHaveLength(2);
		expect(await onlyDelivery(t, disabled.endpoint.id)).toMatchObject({
			state: "failed",
			error: "endpoint_disabled",
			attempts: 1,
		});
		expect(await deliveriesOf(t, removed.endpoint.id)).toEqual([]);
	});

	it("sends a due event one time when two servers look for it", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		t.sender.results = [{ ok: false, status: 500, error: new Error("500") }];
		const s = await service(t);
		await t.services.catalog.setStatus(ADMIN, s.id, "major_outage");
		await settled(t, saved.id);
		const other = createServices({
			store: t.store,
			notifier: t.notifier,
			webhookSender: t.sender.send,
			inboundHttp: t.http.fetch,
			config: t.config,
			now: t.now,
		});
		t.clock.advance(WEBHOOK_RETRY_DELAYS_MS[0]);
		await Promise.all([t.services.webhooks.sweep(), other.webhooks.sweep()]);
		expect(t.sender.requests).toHaveLength(2);
		expect(await onlyDelivery(t, saved.id)).toMatchObject({
			state: "succeeded",
			attempts: 2,
		});
	});

	it("sends again an event that a stopped server left in progress", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const now = t.clock.now().toISOString();
		const row = (overrides: Partial<WebhookDelivery>): WebhookDelivery => ({
			id: "whd_auto",
			endpointId: saved.id,
			eventType: "service.status_changed_v1",
			body: "{}",
			state: "sending",
			schedule: "auto",
			attempts: 0,
			createdAt: now,
			updatedAt: now,
			...overrides,
		});
		await t.store.insert("webhook_deliveries", row({}));
		await t.store.insert(
			"webhook_deliveries",
			row({ id: "whd_once", schedule: "once", eventType: "webhook.test_v1" }),
		);
		// A delivery in progress for less than 2 minutes stays.
		await t.services.webhooks.sweep();
		expect(t.sender.requests).toHaveLength(0);
		t.clock.advance(3 * MINUTE);
		await t.services.webhooks.sweep();
		expect(t.sender.requests).toHaveLength(1);
		expect(await t.store.get("webhook_deliveries", "whd_auto")).toMatchObject({
			state: "succeeded",
			attempts: 2,
		});
		expect(await t.store.get("webhook_deliveries", "whd_once")).toMatchObject({
			state: "failed",
			attempts: 1,
			error: "interrupted",
		});
	});

	it("does not send an event when the secret cannot be decrypted", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const stored = (await t.store.get(
			"webhook_endpoints",
			saved.id,
		)) as WebhookEndpoint;
		await t.store.update("webhook_endpoints", {
			...stored,
			secret: "v1.00000000.AAAA.AAAA",
		});
		await expect(
			t.services.webhooks.sendTest(ADMIN, saved.id),
		).resolves.toMatchObject({
			state: "failed",
			attempts: 0,
			error: "secret",
		});
		expect(t.sender.requests).toHaveLength(0);
		expect(error).toHaveBeenCalledWith(
			expect.stringMatching(
				`^\\[webhooks\\] cannot decrypt the secret of ${saved.id}`,
			),
		);
	});

	it("logs a store failure during a send and during a pass", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const s = await service(t);
		const get = t.store.get.bind(t.store);
		vi.spyOn(t.store, "get").mockImplementation(
			async (collection, id, options) => {
				if (collection === "webhook_endpoints") {
					throw new Error("timeout");
				}
				return get(collection, id, options);
			},
		);
		await t.services.catalog.setStatus(ADMIN, s.id, "major_outage");
		await vi.waitFor(() =>
			expect(error).toHaveBeenCalledWith(
				expect.stringMatching(
					/^\[webhooks\] failed to deliver whd_\w+: timeout$/,
				),
			),
		);
		vi.mocked(t.store.get).mockRestore();
		expect((await onlyDelivery(t, saved.id)).state).toBe("sending");
		vi.spyOn(t.store, "find").mockRejectedValueOnce(new Error("offline"));
		await t.services.webhooks.sweep();
		expect(error).toHaveBeenCalledWith(
			"[webhooks] failed to send the deliveries that are due: offline",
		);
		// The next pass starts the delivery again.
		t.clock.advance(2 * MINUTE);
		await t.services.webhooks.sweep();
		expect(await onlyDelivery(t, saved.id)).toMatchObject({
			state: "succeeded",
			attempts: 2,
		});
	});

	it("starts a pass when a delivery that a stopped server left becomes old", async () => {
		vi.useFakeTimers();
		try {
			const t = context();
			const { endpoint: saved } = await endpoint(t);
			const now = t.clock.now().toISOString();
			await t.store.insert("webhook_deliveries", {
				id: "whd_left",
				endpointId: saved.id,
				eventType: "incident.created_v1",
				body: "{}",
				state: "sending",
				schedule: "auto",
				attempts: 0,
				createdAt: now,
				updatedAt: now,
			});
			// The server starts again at once. The delivery is not old yet.
			await t.services.webhooks.sweep();
			expect(t.sender.requests).toHaveLength(0);
			t.clock.advance(2 * MINUTE);
			await vi.advanceTimersByTimeAsync(2 * MINUTE);
			await vi.waitFor(async () =>
				expect(
					await t.store.get("webhook_deliveries", "whd_left"),
				).toMatchObject({ state: "succeeded", attempts: 2 }),
			);
		} finally {
			vi.useRealTimers();
		}
	});

	it("records each result when one change sends many events to one endpoint", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		t.sender.result = { ok: false, status: 500, error: new Error("500") };
		const services = [];
		for (let index = 0; index < 12; index++) {
			services.push(
				await t.services.catalog.create(ADMIN, { name: `API ${index}` }),
			);
		}
		// The answers come back at the same time.
		const release = t.sender.hold();
		await Promise.all(
			services.map((item) =>
				t.services.catalog.setStatus(ADMIN, item.id, "major_outage"),
			),
		);
		await vi.waitFor(() => expect(t.sender.requests).toHaveLength(12));
		release();
		await vi.waitFor(async () => {
			const rows = await deliveriesOf(t, saved.id);
			expect(rows).toHaveLength(12);
			expect(rows.every((row) => row.attempts === 1)).toBe(true);
		});
		await vi.waitFor(async () =>
			expect(
				(await t.services.webhooks.get(ADMIN, saved.id)).lastFailureAt,
			).toBeDefined(),
		);
		expect(error).not.toHaveBeenCalled();
		const rows = await deliveriesOf(t, saved.id);
		expect(rows.every((row) => row.state === "pending")).toBe(true);
		expect((await t.services.webhooks.get(ADMIN, saved.id)).failingSince).toBe(
			t.clock.now().toISOString(),
		);
	});

	it("logs a failed write of the result", async () => {
		const store = new LockedStore();
		const t = createTestContext({ env: { ENCRYPTION_KEY: KEY }, store });
		const { endpoint: saved } = await endpoint(t);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		store.locked = "webhook_endpoints";
		const s = await service(t);
		await t.services.catalog.setStatus(ADMIN, s.id, "major_outage");
		await vi.waitFor(() =>
			expect(error).toHaveBeenCalledWith(
				`[webhooks] failed to record the result for ${saved.id}: ${WEBHOOK_ENDPOINT_CHANGED}`,
			),
		);
		expect((await onlyDelivery(t, saved.id)).state).toBe("succeeded");
	});

	it("sends again only a failed delivery", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const sent = await t.services.webhooks.sendTest(ADMIN, saved.id);
		await expect(t.services.webhooks.retry(ADMIN, sent.id)).rejects.toThrow(
			WEBHOOK_DELIVERY_NOT_FAILED,
		);
		await expect(
			t.services.webhooks.retry(ADMIN, "whd_none"),
		).rejects.toBeInstanceOf(NotFoundError);
		t.sender.results = [{ ok: false, status: 500, error: new Error("500") }];
		const failed = await t.services.webhooks.sendTest(ADMIN, saved.id);
		expect(failed.state).toBe("failed");
		const retried = await t.services.webhooks.retry(ADMIN, failed.id);
		expect(retried).toMatchObject({
			id: failed.id,
			state: "succeeded",
			attempts: 2,
		});
		expect(retried).not.toHaveProperty("error");
		expect(t.sender.requests.at(-1)?.headers["webhook-id"]).toBe(failed.id);
	});

	it("shows the log in pages, the newest first, and keeps it for 30 days", async () => {
		const t = context();
		const { endpoint: saved } = await endpoint(t);
		const base = t.clock.now().getTime();
		for (let index = 0; index <= WEBHOOK_LOG_PAGE_SIZE; index++) {
			const at = new Date(base + index * 1000).toISOString();
			await t.store.insert("webhook_deliveries", {
				id: `whd_${String(index).padStart(3, "0")}`,
				endpointId: saved.id,
				eventType: "incident.created_v1",
				body: "{}",
				state: index === 0 ? "failed" : "succeeded",
				schedule: "auto",
				attempts: 1,
				createdAt: at,
				updatedAt: at,
			});
		}
		const first = await t.services.webhooks.deliveries(ADMIN, saved.id);
		expect(first.deliveries).toHaveLength(WEBHOOK_LOG_PAGE_SIZE);
		expect(first.deliveries[0]?.id).toBe(`whd_0${WEBHOOK_LOG_PAGE_SIZE}`);
		expect(first.hasMore).toBe(true);
		const second = await t.services.webhooks.deliveries(ADMIN, saved.id, {
			page: 1,
		});
		expect(second).toMatchObject({ page: 1, hasMore: false });
		expect(second.deliveries.map((row) => row.id)).toEqual(["whd_000"]);
		const failed = await t.services.webhooks.deliveries(ADMIN, saved.id, {
			state: "failed",
		});
		expect(failed.deliveries.map((row) => row.id)).toEqual(["whd_000"]);
		await expect(
			t.services.webhooks.deliveries(ADMIN, "whe_none"),
		).rejects.toBeInstanceOf(NotFoundError);

		t.clock.advance(30 * DAY + WEBHOOK_LOG_PAGE_SIZE * 1000);
		const pruned = await t.services.webhooks.deliveries(ADMIN, saved.id);
		expect(pruned.deliveries.map((row) => row.id)).toEqual([
			`whd_0${WEBHOOK_LOG_PAGE_SIZE}`,
		]);
	});
});

describe("WebhookService events", () => {
	async function received(t: TestContext, count: number) {
		await vi.waitFor(() => expect(t.sender.requests).toHaveLength(count));
		return t.sender.requests.map((request) => JSON.parse(request.body));
	}

	it("sends an event for each change to an incident or a maintenance", async () => {
		const t = createTestContext({
			env: { ENCRYPTION_KEY: KEY },
			config: { siteUrl: "https://status.example.com/" },
		});
		const types = [
			"incident.created_v1",
			"incident.updated_v1",
			"incident.resolved_v1",
			"incident.deleted_v1",
			"maintenance.scheduled_v1",
			"maintenance.updated_v1",
			"maintenance.completed_v1",
			"maintenance.deleted_v1",
		] as const;
		await endpoint(t, [...types]);
		const api = await service(t);
		const hidden = await t.services.catalog.create(ADMIN, {
			name: "Internal",
			hidden: true,
		});
		const incident = await t.services.incidents.create(ADMIN, {
			title: "Errors",
			message: "We see errors.",
			serviceIds: [api.id, hidden.id],
			notify: false,
		});
		await t.services.incidents.postUpdate(ADMIN, incident.id, {
			message: "A fix is ready.",
			status: "monitoring",
			notify: false,
		});
		await t.services.incidents.edit(ADMIN, incident.id, {
			serviceIds: [api.id],
		});
		await t.services.incidents.resolve(ADMIN, incident.id, undefined, false);
		await t.services.incidents.delete(ADMIN, incident.id, { reason: "Test" });
		const maintenance = await t.services.incidents.create(ADMIN, {
			kind: "maintenance",
			title: "Upgrade",
			message: "We upgrade the database.",
			serviceIds: [api.id],
			scheduledStart: "2026-11-03T00:00:00.000Z",
			scheduledEnd: "2026-11-03T02:00:00.000Z",
			notify: false,
		});
		await t.services.incidents.postUpdate(ADMIN, maintenance.id, {
			message: "Started.",
			status: "in_progress",
			notify: false,
		});
		await t.services.incidents.resolve(ADMIN, maintenance.id, undefined, false);
		await t.services.incidents.delete(ADMIN, maintenance.id, {
			reason: "Test",
		});

		const bodies = await received(t, 9);
		// The server sends events in parallel, so the order can change.
		expect(bodies.map((body) => body.type).sort()).toEqual(
			[...types, "incident.updated_v1"].sort(),
		);
		const find = (type: string) => bodies.filter((body) => body.type === type);
		const created = find("incident.created_v1")[0].data;
		expect(created.incident).toMatchObject({
			id: incident.id,
			kind: "incident",
			title: "Errors",
			status: "investigating",
			services: [api.id, hidden.id],
		});
		expect(created.update).toMatchObject({ message: "We see errors." });
		expect(created.services.map((item: { id: string }) => item.id)).toEqual([
			api.id,
			hidden.id,
		]);
		expect(created.url).toBe(
			`https://status.example.com/incidents/${incident.id}`,
		);
		expect(created.page).toEqual({
			name: expect.any(String),
			url: "https://status.example.com",
		});
		// An edit has no post.
		expect(
			find("incident.updated_v1").map(
				(body) => body.data.update?.message ?? null,
			),
		).toEqual(expect.arrayContaining(["A fix is ready.", null]));
		expect(find("incident.deleted_v1")[0].data).toEqual({
			id: incident.id,
			kind: "incident",
			deletedAt: expect.any(String),
		});
		expect(find("maintenance.completed_v1")[0].data.incident).toMatchObject({
			id: maintenance.id,
			status: "completed",
		});
	});
});
