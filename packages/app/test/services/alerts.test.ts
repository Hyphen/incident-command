import { ALERT_DEDUP_KEY_MAX } from "@/lib/domain/alert-rules";
import type { CreateAlertSourceInput } from "@/lib/domain/schemas";
import type { AlertSource } from "@/lib/domain/types";
import {
	ConflictError,
	NotFoundError,
	PermissionDeniedError,
	StoreUnavailableError,
	ValidationError,
} from "@/lib/errors";
import {
	ALERT_ALREADY_RESOLVED,
	ALERT_ALREADY_ROUTED,
	ALERT_CHANGED,
	ALERT_EVENT_RETENTION_MS,
	ALERT_PAGE_SIZE,
	ALERT_RETENTION_MS,
	openKeyFor,
	ROUTING_CLAIM_MS,
} from "@/lib/services/alerts";
import {
	addSource,
	alertContext,
	inboundEmail,
	sendgridIntegration,
} from "../alerts/support";
import { ADMIN, agentActor, defined, EDITOR, VIEWER } from "../helpers";

const RESOLVE_RULES = {
	dedup: { mode: "subject" as const },
	resolve: {
		field: "subject" as const,
		match: "starts_with" as const,
		values: ["[OK]"],
	},
	strip: ["[FIRING]", "[OK]"],
};
const INCIDENT = {
	route: "incident" as const,
	publicTitle: "Degraded service",
	publicMessage: "We see errors and we are looking into them.",
};

async function setup(input: Partial<CreateAlertSourceInput> = {}) {
	const t = alertContext();
	const { integration } = await sendgridIntegration(t);
	const source = await addSource(t, integration.id, input);
	const record = (overrides: Parameters<typeof inboundEmail>[0] = {}) =>
		t.services.alerts.record(source, inboundEmail(overrides));
	const reload = async () =>
		(await t.services.alertSources.find(source.id)) as AlertSource;
	return { t, integration, source, record, reload };
}

describe("AlertService.record", () => {
	it("fires an alert, keeps the event and sends the webhook event", async () => {
		const { t, source, record } = await setup();
		const emit = vi.spyOn(t.services.webhooks, "emit");
		const event = await record({
			deliveryKey: "m:one@example.com",
			messageId: "<one@example.com>",
			providerRef: "ref-1",
		});
		expect(event).toMatchObject({
			outcome: "fired",
			sourceId: source.id,
			subject: "High CPU on db-1",
			messageId: "<one@example.com>",
			providerRef: "ref-1",
		});
		const { alert, events } = await t.services.alerts.get(
			VIEWER,
			event.alertId as string,
		);
		expect(alert).toMatchObject({
			status: "firing",
			title: "High CPU on db-1",
			priority: "high",
			sourceName: "Grafana",
			eventCount: 1,
			lastEventId: event.id,
		});
		expect(events.map((e) => e.id)).toEqual([event.id]);
		expect(emit).toHaveBeenCalledWith("alert.fired_v1", expect.any(Function));
		expect(await defined(emit.mock.calls[0])[1]()).toMatchObject({
			id: alert.id,
		});

		// A provider retry of the same delivery changes nothing.
		const retry = await record({ deliveryKey: "m:one@example.com" });
		expect(retry.id).toBe(event.id);
		expect((await t.services.alerts.list(VIEWER)).alerts).toHaveLength(1);
		expect(emit).toHaveBeenCalledTimes(1);
	});

	it("adds an email with the same key to the firing alert", async () => {
		const { t, record } = await setup({
			rules: { dedup: { mode: "subject" } },
		});
		const first = await record();
		const second = await record();
		expect(second).toMatchObject({
			outcome: "deduplicated",
			alertId: first.alertId,
		});
		const { alert } = await t.services.alerts.get(
			VIEWER,
			first.alertId as string,
		);
		expect(alert.eventCount).toBe(2);
		expect(alert.lastEventId).toBe(second.id);
	});

	it("finishes the route and the event of an email that stopped after the alert write", async () => {
		const { t, record } = await setup({ route: "draft" });
		const emit = vi.spyOn(t.services.webhooks, "emit");
		vi.spyOn(t.services.drafts, "create").mockRejectedValueOnce(
			new StoreUnavailableError("down"),
		);
		await expect(
			record({ deliveryKey: "m:stop@example.com" }),
		).rejects.toBeInstanceOf(StoreUnavailableError);
		expect(emit).not.toHaveBeenCalled();
		// The provider sends the email again before the claim expires.
		const again = await record({ deliveryKey: "m:stop@example.com" });
		expect(again.outcome).toBe("fired");
		const { alert } = await t.services.alerts.get(
			VIEWER,
			again.alertId as string,
		);
		expect(alert.eventCount).toBe(1);
		expect(alert.draftId).toBeDefined();
		expect(emit).toHaveBeenCalledTimes(1);
		expect(emit).toHaveBeenCalledWith("alert.fired_v1", expect.any(Function));
	});

	it("counts a duplicate email one time when it stopped after the alert write", async () => {
		const { t, record } = await setup({
			rules: { dedup: { mode: "subject" } },
		});
		const emit = vi.spyOn(t.services.webhooks, "emit");
		await record({ deliveryKey: "m:a@example.com" });
		const second = await record({ deliveryKey: "m:b@example.com" });
		await t.store.update("alert_events", {
			...defined(await t.store.get("alert_events", second.id)),
			outcome: "received",
		});
		const again = await record({ deliveryKey: "m:b@example.com" });
		expect(again.outcome).toBe("deduplicated");
		const { alert } = await t.services.alerts.get(
			VIEWER,
			again.alertId as string,
		);
		expect(alert.eventCount).toBe(2);
		expect(emit).toHaveBeenCalledTimes(1);
	});

	it("keeps two alerts for long keys that start with the same text", async () => {
		const { t, record } = await setup({
			rules: { dedup: { mode: "subject" } },
		});
		const start = "x".repeat(ALERT_DEDUP_KEY_MAX);
		const first = await record({ subject: `${start} db-1` });
		const second = await record({ subject: `${start} db-2` });
		expect(second.outcome).toBe("fired");
		expect(second.alertId).not.toBe(first.alertId);
		const { alert } = await t.services.alerts.get(
			VIEWER,
			second.alertId as string,
		);
		expect(alert.dedupKey).toBe(start);
	});

	it("resolves the firing alert of the key and ignores a resolve email without one", async () => {
		const { t, record } = await setup({ rules: RESOLVE_RULES });
		const emit = vi.spyOn(t.services.webhooks, "emit");
		expect((await record({ subject: "[OK] High CPU" })).outcome).toBe(
			"no_match",
		);
		const fired = await record({ subject: "[FIRING] High CPU" });
		const resolved = await record({ subject: "[OK] High CPU" });
		expect(resolved).toMatchObject({
			outcome: "resolved",
			alertId: fired.alertId,
		});
		const { alert } = await t.services.alerts.get(
			VIEWER,
			fired.alertId as string,
		);
		expect(alert).toMatchObject({
			status: "resolved",
			openKey: `resolved:${alert.id}`,
			eventCount: 2,
			resolvedBy: { type: "system", name: "Alert source: Grafana" },
		});
		expect(emit.mock.calls.map((call) => call[0])).toEqual([
			"alert.fired_v1",
			"alert.resolved_v1",
		]);
		// The key is free again after the resolve.
		expect((await record({ subject: "[FIRING] High CPU" })).outcome).toBe(
			"fired",
		);
	});

	it("drops a new alert when the source has too many firing alerts", async () => {
		const { t, record, reload } = await setup();
		vi.spyOn(t.store, "count").mockResolvedValueOnce(1000);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const event = await record();
		expect(event.outcome).toBe("dropped");
		expect(event.alertId).toBeUndefined();
		expect((await reload()).throttledReason).toBe("open_limit");
		vi.restoreAllMocks();
	});

	it("reads the alert again when a different email inserts the same key first", async () => {
		const { t, source, record } = await setup({
			rules: { dedup: { mode: "source" } },
		});
		const insert = t.store.insert.bind(t.store);
		const spy = vi.spyOn(t.store, "insert");
		spy.mockImplementationOnce(insert).mockImplementationOnce(async () => {
			spy.mockImplementation(insert);
			await t.services.alerts.record(source, inboundEmail());
			throw new ConflictError("duplicate key");
		});
		const event = await record();
		expect(event.outcome).toBe("deduplicated");
		spy.mockRestore();
	});

	it("passes a store failure through and fails after the attempts end", async () => {
		const { t, record } = await setup({ rules: { dedup: { mode: "source" } } });
		t.control.broken.add("insert:alerts");
		await expect(record()).rejects.toThrow("insert alerts failed");
		t.control.broken.clear();
		t.control.broken.add("insert:alert_events");
		await expect(record()).rejects.toThrow("insert alert_events failed");
		t.control.broken.clear();
		await record();
		t.control.locked.add("alerts");
		await expect(record()).rejects.toThrow(ALERT_CHANGED);
	});

	it("fails a resolve email after the attempts end", async () => {
		const { t, record } = await setup({ rules: RESOLVE_RULES });
		await record({ subject: "[FIRING] A" });
		t.control.locked.add("alerts");
		await expect(record({ subject: "[OK] A" })).rejects.toThrow(ALERT_CHANGED);
	});

	it("puts the service of the source on the alert", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(t);
		const api = await t.services.catalog.create(EDITOR, { name: "API" });
		const source = await addSource(t, integration.id, { serviceId: api.id });
		const event = await t.services.alerts.record(source, inboundEmail());
		const { alert } = await t.services.alerts.get(
			ADMIN,
			event.alertId as string,
		);
		expect(alert.serviceId).toBe(api.id);
		expect(
			(await t.services.alerts.list(ADMIN, { serviceId: api.id })).alerts,
		).toHaveLength(1);
		expect(openKeyFor(source.id, "x")).toMatch(
			new RegExp(`^${source.id}:[0-9a-f]{64}$`),
		);
	});
});

describe("AlertService routes", () => {
	it("makes one draft for each source and links later alerts to it", async () => {
		const { t, record, reload } = await setup({ route: "draft" });
		const first = await record({ subject: "One" });
		const alert = (await t.services.alerts.get(ADMIN, first.alertId as string))
			.alert;
		expect(alert.draftId).toBeDefined();
		const draft = await t.services.drafts.get(alert.draftId as string);
		expect(draft).toMatchObject({
			state: "pending",
			createdBy: { type: "system", name: "Alert source: Grafana" },
			content: { title: "One", impact: "major" },
		});
		expect((await reload()).routing).toMatchObject({
			alertId: alert.id,
			draftId: draft.id,
		});
		const second = await record({ subject: "Two" });
		const linked = (
			await t.services.alerts.get(ADMIN, second.alertId as string)
		).alert;
		expect(linked.draftId).toBe(draft.id);

		// An approved draft gives its incident to the next alert.
		const { incident } = await t.services.drafts.approve(
			ADMIN,
			draft.id,
			draft.content,
		);
		const third = await record({ subject: "Three" });
		expect(
			(await t.services.alerts.get(ADMIN, third.alertId as string)).alert
				.incidentId,
		).toBe(incident.id);

		// A closed incident lets the next alert make a new draft.
		await t.services.incidents.resolve(ADMIN, incident.id);
		const fourth = await record({ subject: "Four" });
		const next = (await t.services.alerts.get(ADMIN, fourth.alertId as string))
			.alert;
		expect(next.draftId).toBeDefined();
		expect(next.draftId).not.toBe(draft.id);

		// A discarded draft lets the next alert make a new draft too.
		await t.services.drafts.discard(ADMIN, next.draftId as string);
		const fifth = await record({ subject: "Five" });
		const last = (await t.services.alerts.get(ADMIN, fifth.alertId as string))
			.alert;
		expect(last.draftId).not.toBe(next.draftId);
	});

	it("makes one incident with the public text of the source", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(t);
		const api = await t.services.catalog.create(EDITOR, { name: "API" });
		const eu = await t.services.regions.create(ADMIN, { name: "EU" });
		const source = await addSource(t, integration.id, {
			...INCIDENT,
			serviceId: api.id,
			regionIds: [eu.id],
			defaultPriority: "critical",
		});
		const first = await t.services.alerts.record(source, inboundEmail());
		const alert = (await t.services.alerts.get(ADMIN, first.alertId as string))
			.alert;
		expect(alert.incidentId).toBe(`inc_${alert.id.slice(4)}`);
		const incident = await t.services.incidents.get(alert.incidentId as string);
		expect(incident).toMatchObject({
			title: "Degraded service",
			impact: "critical",
			serviceIds: [api.id],
		});
		expect(incident.updates[0]?.notified).toBe(false);
		const second = await t.services.alerts.record(
			source,
			inboundEmail({ subject: "Other" }),
		);
		expect(
			(await t.services.alerts.get(ADMIN, second.alertId as string)).alert
				.incidentId,
		).toBe(incident.id);
	});

	it("uses an incident that an earlier attempt for the alert made", async () => {
		const { t, record } = await setup(INCIDENT);
		const create = t.services.incidents.create.bind(t.services.incidents);
		vi.spyOn(t.services.incidents, "create").mockImplementationOnce(
			async (...args) => {
				await create(...args);
				throw new ConflictError("exists");
			},
		);
		const event = await record();
		const alert = (await t.services.alerts.get(ADMIN, event.alertId as string))
			.alert;
		expect(alert.incidentId).toBe(`inc_${alert.id.slice(4)}`);
		expect(alert.routingError).toBeUndefined();
	});

	it("keeps a routing problem on the alert and frees the slot", async () => {
		const { t, record, reload } = await setup(INCIDENT);
		vi.spyOn(t.services.incidents, "create").mockRejectedValueOnce(
			new ConflictError("A different incident has this id."),
		);
		const event = await record();
		const alert = (await t.services.alerts.get(ADMIN, event.alertId as string))
			.alert;
		expect(alert.routingError).toBe("A different incident has this id.");
		expect(alert.incidentId).toBeUndefined();
		expect((await reload()).routing).toBeUndefined();
		expect(event.outcome).toBe("fired");
	});

	it("passes a failure that is not a routing problem through", async () => {
		const { t, record } = await setup({ route: "draft" });
		const spy = vi.spyOn(t.services.drafts, "create");
		spy.mockRejectedValueOnce(new StoreUnavailableError("down"));
		await expect(record()).rejects.toBeInstanceOf(StoreUnavailableError);
		// The claim of the failed alert holds the slot until it expires.
		t.clock.advance(ROUTING_CLAIM_MS);
		spy.mockRejectedValueOnce(new Error("bug"));
		await expect(record()).rejects.toThrow("bug");
	});

	it("leaves a slot that a different alert took during the work", async () => {
		const { t, record, reload } = await setup({ route: "draft" });
		const steal = async () => {
			await t.services.alertSources.mutate((await reload()).id, (current) => ({
				...current,
				routing: { alertId: "alr_other", claimedAt: t.now().toISOString() },
			}));
		};
		const create = t.services.drafts.create.bind(t.services.drafts);
		const spy = vi.spyOn(t.services.drafts, "create");
		spy.mockImplementationOnce(async (...args) => {
			const draft = await create(...args);
			await steal();
			return draft;
		});
		const linked = await record({ subject: "A" });
		expect((await reload()).routing?.alertId).toBe("alr_other");
		expect(
			(await t.services.alerts.get(ADMIN, linked.alertId as string)).alert
				.draftId,
		).toBeDefined();

		spy.mockImplementationOnce(async () => {
			await t.services.alertSources.mutate((await reload()).id, (current) => {
				const next = { ...current };
				delete next.routing;
				return next;
			});
			await steal();
			throw new ValidationError("No.");
		});
		t.clock.advance(ROUTING_CLAIM_MS);
		const failed = await record({ subject: "B" });
		expect(
			(await t.services.alerts.get(ADMIN, failed.alertId as string)).alert
				.routingError,
		).toBe("No.");
		expect((await reload()).routing?.alertId).toBe("alr_other");
	});

	it("links an alert that waited for the claim to the target of the claim", async () => {
		const { t, record } = await setup({ route: "draft" });
		const create = t.services.drafts.create.bind(t.services.drafts);
		let waiting: Awaited<ReturnType<typeof record>> | undefined;
		vi.spyOn(t.services.drafts, "create").mockImplementationOnce(
			async (...args) => {
				// A second alert arrives while the first alert makes the draft.
				waiting = await record({ subject: "B" });
				return create(...args);
			},
		);
		const holder = await record({ subject: "A" });
		const { alert } = await t.services.alerts.get(
			ADMIN,
			holder.alertId as string,
		);
		expect(alert.draftId).toBeDefined();
		expect(
			(await t.services.alerts.get(ADMIN, defined(waiting).alertId as string))
				.alert.draftId,
		).toBe(alert.draftId);
	});

	it("keeps the link of a waiting alert that changed during the work", async () => {
		const { t, record } = await setup({ route: "draft" });
		const create = t.services.drafts.create.bind(t.services.drafts);
		let waiting: Awaited<ReturnType<typeof record>> | undefined;
		vi.spyOn(t.services.drafts, "create").mockImplementationOnce(
			async (...args) => {
				waiting = await record({ subject: "B" });
				return create(...args);
			},
		);
		// A person links the waiting alert after the holder reads the alerts.
		const find = t.store.find.bind(t.store);
		vi.spyOn(t.store, "find").mockImplementation(async (...args) => {
			const found = await find(...args);
			const query = JSON.stringify(args[1]);
			if (args[0] === "alerts" && query.includes('"status"') && waiting) {
				const current = defined(
					await t.store.get("alerts", waiting.alertId as string),
				);
				await t.store.update("alerts", {
					...current,
					incidentId: "inc_person",
					version: current.version + 1,
				});
				waiting = undefined;
			}
			return found;
		});
		const holder = await record({ subject: "A" });
		vi.mocked(t.store.find).mockRestore();
		const alerts = (await t.services.alerts.list(ADMIN)).alerts;
		const other = defined(alerts.find((a) => a.id !== holder.alertId));
		expect(other.incidentId).toBe("inc_person");
		expect(other.draftId).toBeUndefined();
	});

	it("keeps the target when the waiting alerts cannot be linked", async () => {
		const { t, record } = await setup({ route: "draft" });
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const create = t.services.drafts.create.bind(t.services.drafts);
		vi.spyOn(t.services.drafts, "create").mockImplementationOnce(
			async (...args) => {
				const draft = await create(...args);
				t.control.broken.add("find:alerts");
				return draft;
			},
		);
		const event = await record();
		t.control.broken.clear();
		expect(
			(await t.services.alerts.get(ADMIN, event.alertId as string)).alert
				.draftId,
		).toBeDefined();
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("[alerts] failed to link the alerts that waited"),
		);
	});

	it("takes an old claim and uses the target that the claim holder made", async () => {
		const { t, record, reload } = await setup({ route: "draft" });
		// The holder makes its draft and stops before it saves the target.
		vi.spyOn(t.services.alertSources, "mutate").mockRejectedValueOnce(
			new StoreUnavailableError("down"),
		);
		await expect(record({ subject: "A" })).rejects.toBeInstanceOf(
			StoreUnavailableError,
		);
		const [draft] = (await t.services.drafts.list()).filter(
			(d) => d.state === "pending",
		);
		// A recent claim and an old claim both give the draft of the holder.
		const late = await record({ subject: "B" });
		expect(
			(await t.services.alerts.get(ADMIN, late.alertId as string)).alert
				.draftId,
		).toBe(defined(draft).id);
		t.clock.advance(ROUTING_CLAIM_MS);
		const taken = await record({ subject: "C" });
		expect(
			(await t.services.alerts.get(ADMIN, taken.alertId as string)).alert
				.draftId,
		).toBe(defined(draft).id);
		expect((await t.services.drafts.list()).length).toBe(1);
		expect((await reload()).routing?.alertId).not.toBe(taken.alertId);
	});

	it("takes an old claim and uses the incident that the claim holder made", async () => {
		const { t, record } = await setup(INCIDENT);
		vi.spyOn(t.services.alertSources, "mutate").mockRejectedValueOnce(
			new StoreUnavailableError("down"),
		);
		await expect(record({ subject: "A" })).rejects.toBeInstanceOf(
			StoreUnavailableError,
		);
		t.clock.advance(ROUTING_CLAIM_MS);
		const taken = await record({ subject: "B" });
		const incidents = await t.services.incidents.list();
		expect(incidents).toHaveLength(1);
		expect(
			(await t.services.alerts.get(ADMIN, taken.alertId as string)).alert
				.incidentId,
		).toBe(defined(incidents[0]).id);
	});

	it("follows the stored source and gives up when the slot stays busy", async () => {
		const { t, source, reload } = await setup();
		const asDraft = { ...source, route: "draft" as const };
		const event = await t.services.alerts.record(asDraft, inboundEmail());
		expect(
			(await t.services.alerts.get(ADMIN, event.alertId as string)).alert
				.draftId,
		).toBeUndefined();
		await t.services.alertSources.update(ADMIN, source.id, { route: "draft" });
		t.control.locked.add("alert_sources");
		const busy = await t.services.alerts.record(
			await reload(),
			inboundEmail({ subject: "Other" }),
		);
		expect(
			(await t.services.alerts.get(ADMIN, busy.alertId as string)).alert
				.draftId,
		).toBeUndefined();
		t.control.locked.clear();
		await t.store.delete("alert_sources", source.id);
		const gone = await t.services.alerts.record(
			asDraft,
			inboundEmail({ subject: "Third" }),
		);
		expect(gone.outcome).toBe("fired");
	});

	it("uses an open incident that the routing record names", async () => {
		const { t, record, reload } = await setup({ route: "draft" });
		const incident = await t.services.incidents.create(ADMIN, {
			title: "Outage",
			message: "Down.",
			notify: false,
		});
		await t.services.alertSources.mutate((await reload()).id, (current) => ({
			...current,
			routing: {
				alertId: "alr_other",
				claimedAt: t.now().toISOString(),
				incidentId: incident.id,
			},
		}));
		const event = await record();
		expect(
			(await t.services.alerts.get(ADMIN, event.alertId as string)).alert
				.incidentId,
		).toBe(incident.id);
		await t.services.alertSources.mutate((await reload()).id, (current) => ({
			...current,
			routing: {
				alertId: "alr_other",
				claimedAt: t.now().toISOString(),
				draftId: "drf_missing",
			},
		}));
		const fresh = await record({ subject: "Other" });
		const alert = (await t.services.alerts.get(ADMIN, fresh.alertId as string))
			.alert;
		expect(alert.draftId).toBeDefined();
		expect(alert.draftId).not.toBe("drf_missing");
	});
});

describe("AlertService for people", () => {
	it("lists alerts with filters and pages, the newest first", async () => {
		const { t, source, record } = await setup({ defaultPriority: "low" });
		for (let i = 0; i < ALERT_PAGE_SIZE + 1; i++) {
			t.clock.advance(1000);
			await record({ subject: `Alert ${i}` });
		}
		const first = await t.services.alerts.list(VIEWER);
		expect(first.alerts).toHaveLength(ALERT_PAGE_SIZE);
		expect(first.alerts[0]?.title).toBe(`Alert ${ALERT_PAGE_SIZE}`);
		expect(first.hasMore).toBe(true);
		const second = await t.services.alerts.list(VIEWER, { page: 1.7 });
		expect(second).toMatchObject({ page: 1, hasMore: false });
		expect(second.alerts).toHaveLength(1);
		expect(
			(
				await t.services.alerts.list(VIEWER, {
					status: "firing",
					sourceId: source.id,
					priority: "low",
					page: -3,
				})
			).page,
		).toBe(0);
		expect(
			(await t.services.alerts.list(VIEWER, { priority: "high" })).alerts,
		).toEqual([]);
		await expect(t.services.alerts.list(agentActor([]))).rejects.toBeInstanceOf(
			PermissionDeniedError,
		);
	});

	it("removes old events and old resolved alerts once an hour", async () => {
		const { t, record } = await setup({ rules: RESOLVE_RULES });
		const fired = await record({ subject: "[FIRING] A" });
		await record({ subject: "[OK] A" });
		const firing = await record({ subject: "[FIRING] B" });
		await t.services.alerts.list(VIEWER);
		t.clock.advance(ALERT_EVENT_RETENTION_MS + 1);
		await t.services.alerts.list(VIEWER);
		expect(await t.store.get("alert_events", fired.id)).toBeUndefined();
		expect(await t.store.get("alerts", fired.alertId as string)).toBeDefined();
		t.clock.advance(ALERT_RETENTION_MS);
		await t.services.alerts.list(VIEWER);
		expect(
			await t.store.get("alerts", fired.alertId as string),
		).toBeUndefined();
		expect(await t.store.get("alerts", firing.alertId as string)).toBeDefined();
		// A second list in the same hour does not prune.
		const deleteMany = vi.spyOn(t.store, "deleteMany");
		await t.services.alerts.list(VIEWER);
		expect(deleteMany).not.toHaveBeenCalled();
	});

	it("removes old events when an email arrives and logs a failed removal", async () => {
		const { t, record } = await setup();
		const old = await record({ subject: "Old" });
		t.clock.advance(ALERT_EVENT_RETENTION_MS + 1);
		await record({ subject: "New" });
		expect(await t.store.get("alert_events", old.id)).toBeUndefined();

		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(t.store, "deleteMany").mockRejectedValueOnce(new Error("down"));
		t.clock.advance(ALERT_RETENTION_MS);
		expect((await record({ subject: "Later" })).outcome).toBe("fired");
		expect(error).toHaveBeenCalledWith(
			"[alerts] failed to remove old alerts: down",
		);
	});

	it("lets an editor resolve a firing alert one time", async () => {
		const { t, record } = await setup();
		const emit = vi.spyOn(t.services.webhooks, "emit");
		const event = await record();
		const resolved = await t.services.alerts.resolve(
			EDITOR,
			event.alertId as string,
		);
		expect(resolved).toMatchObject({
			status: "resolved",
			resolvedBy: { type: "member", id: EDITOR.id },
		});
		expect(emit).toHaveBeenLastCalledWith(
			"alert.resolved_v1",
			expect.any(Function),
		);
		await expect(
			t.services.alerts.resolve(EDITOR, event.alertId as string),
		).rejects.toThrow(ALERT_ALREADY_RESOLVED);
		await expect(
			t.services.alerts.resolve(VIEWER, event.alertId as string),
		).rejects.toBeInstanceOf(PermissionDeniedError);
		await expect(
			t.services.alerts.get(VIEWER, "alr_missing"),
		).rejects.toBeInstanceOf(NotFoundError);
		t.control.locked.add("alerts");
		const second = await record({ subject: "Other" });
		await expect(
			t.services.alerts.resolve(EDITOR, second.alertId as string),
		).rejects.toThrow(ALERT_CHANGED);
	});

	it("makes a draft from an alert that has no draft or incident", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(t);
		const api = await t.services.catalog.create(EDITOR, { name: "API" });
		const eu = await t.services.regions.create(ADMIN, { name: "EU" });
		const source = await addSource(t, integration.id, {
			serviceId: api.id,
			regionIds: [eu.id],
		});
		const event = await t.services.alerts.record(
			source,
			inboundEmail({ text: "" }),
		);
		const id = event.alertId as string;
		const draft = await t.services.alerts.createDraft(EDITOR, id);
		expect(draft).toMatchObject({
			createdBy: { id: EDITOR.id },
			content: { title: "High CPU on db-1", message: "High CPU on db-1" },
		});
		expect(draft.content.serviceIds).toEqual([api.id]);
		expect((await t.services.alerts.get(EDITOR, id)).alert.draftId).toBe(
			draft.id,
		);
		await expect(t.services.alerts.createDraft(EDITOR, id)).rejects.toThrow(
			ALERT_ALREADY_ROUTED,
		);

		// The draft of an alert whose source is gone has no services.
		const other = await t.services.alerts.record(
			source,
			inboundEmail({ subject: "Other" }),
		);
		await t.store.delete("alert_sources", source.id);
		const plain = await t.services.alerts.createDraft(
			EDITOR,
			other.alertId as string,
		);
		expect(plain.content.serviceIds).toEqual([]);
		await expect(
			t.services.alerts.createDraft(VIEWER, other.alertId as string),
		).rejects.toBeInstanceOf(PermissionDeniedError);
	});
});
