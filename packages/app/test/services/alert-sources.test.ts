import {
	ConflictError,
	NotFoundError,
	PermissionDeniedError,
} from "@/lib/errors";
import {
	ALERT_PUBLIC_TEXT_REQUIRED,
	ALERT_RESOLVE_NEEDS_KEY,
	ALERT_SOURCE_CHANGED,
	ALERT_SOURCE_LIMIT_REACHED,
	ALERT_SOURCE_REGIONS_REQUIRED,
	MAX_ALERT_SOURCES,
	sourceActor,
} from "@/lib/services/alert-sources";
import {
	addSource,
	alertContext,
	DOMAIN,
	sendgridIntegration,
} from "../alerts/support";
import { ADMIN, agentActor, EDITOR } from "../helpers";

const INCIDENT = {
	route: "incident" as const,
	publicTitle: "Degraded service",
	publicMessage: "We see errors and we are looking into them.",
};
const RESOLVE_RULES = {
	dedup: { mode: "subject" as const },
	resolve: {
		field: "subject" as const,
		match: "contains" as const,
		values: ["OK"],
	},
};

async function setup() {
	const t = alertContext();
	const { integration } = await sendgridIntegration(t);
	return { t, integration };
}

describe("AlertSourceService", () => {
	it("adds a source with the default rules and an address on the provider domain", async () => {
		const { t, integration } = await setup();
		const source = await t.services.alertSources.create(ADMIN, {
			name: "Grafana",
			integrationId: integration.id,
		});
		expect(source).toMatchObject({
			name: "Grafana",
			enabled: true,
			defaultPriority: "high",
			route: "none",
			provider: "sendgrid",
			rules: { dedup: { mode: "message" }, strip: [], priority: [] },
		});
		expect(source.address).toMatch(new RegExp(`^[0-9a-z]{24}@${DOMAIN}$`));
		expect(source).not.toHaveProperty("version");
		expect(sourceActor(source)).toEqual({
			type: "system",
			id: source.id,
			name: "Alert source: Grafana",
			role: "editor",
		});
		await expect(
			t.services.alertSources.create(ADMIN, {
				name: "X",
				integrationId: "ain_missing0000000",
			}),
		).rejects.toBeInstanceOf(NotFoundError);
	});

	it("finds the enabled source of an address and its plus form", async () => {
		const { t, integration } = await setup();
		const source = await addSource(t, integration.id);
		const find = (
			address: string,
			target: { id: string; domain: string } = integration,
		) => t.services.alertSources.findByAddress(target, address);
		const token = source.addressToken;
		expect((await find(`${token}@${DOMAIN}`))?.id).toBe(source.id);
		expect((await find(`${token.toUpperCase()}@ALERTS.example.com`))?.id).toBe(
			source.id,
		);
		expect((await find(`team+grafana+${token}@${DOMAIN}`))?.id).toBe(source.id);
		expect(await find(`${token}@other.example.com`)).toBeUndefined();
		expect(await find(`@${DOMAIN}`)).toBeUndefined();
		expect(await find(`${token}x@${DOMAIN}`)).toBeUndefined();
		expect(await find(`${"a".repeat(24)}@${DOMAIN}`)).toBeUndefined();
		expect(
			await find(`${token}@${DOMAIN}`, { id: "ain_other", domain: DOMAIN }),
		).toBeUndefined();
		await t.services.alertSources.update(ADMIN, source.id, { enabled: false });
		expect(await find(`${token}@${DOMAIN}`)).toBeUndefined();
	});

	it("needs the rights of the route from the person who saves the source", async () => {
		const { t, integration } = await setup();
		const create = (
			actor: Parameters<typeof t.services.alertSources.create>[0],
			input = {},
		) =>
			t.services.alertSources.create(actor, {
				name: "Grafana",
				integrationId: integration.id,
				...input,
			});
		const manager = agentActor([
			"alerts.sources.manage",
			"alerts.sources.read",
		]);
		await expect(create(manager, INCIDENT)).rejects.toBeInstanceOf(
			PermissionDeniedError,
		);
		await expect(create(manager, { route: "draft" })).rejects.toThrow(
			'"drafts.write"',
		);
		const publisher = agentActor([
			"alerts.sources.manage",
			"incidents.publish",
		]);
		expect((await create(publisher, INCIDENT)).route).toBe("incident");
		await expect(
			create(publisher, { ...INCIDENT, notifySubscribers: true }),
		).rejects.toThrow('"notifications.send"');
		expect(
			(await create(ADMIN, { ...INCIDENT, notifySubscribers: true }))
				.notifySubscribers,
		).toBe(true);
		await expect(create(EDITOR)).rejects.toBeInstanceOf(PermissionDeniedError);
		await expect(create(ADMIN, { route: "incident" })).rejects.toThrow(
			ALERT_PUBLIC_TEXT_REQUIRED,
		);
		await expect(
			create(ADMIN, {
				rules: { ...RESOLVE_RULES, dedup: { mode: "message" } },
			}),
		).rejects.toThrow(ALERT_RESOLVE_NEEDS_KEY);
		expect(
			(await create(ADMIN, { rules: RESOLVE_RULES })).rules.resolve,
		).toEqual(RESOLVE_RULES.resolve);
	});

	it("checks the service and the regions of the source", async () => {
		const { t, integration } = await setup();
		const create = (input = {}) =>
			t.services.alertSources.create(ADMIN, {
				name: "Grafana",
				integrationId: integration.id,
				...input,
			});
		const api = await t.services.catalog.create(EDITOR, { name: "API" });
		await expect(create({ serviceId: "svc_missing" })).rejects.toBeInstanceOf(
			NotFoundError,
		);
		await expect(create({ regionIds: ["reg_x"] })).rejects.toThrow(
			"Select a service before you select regions.",
		);
		expect((await create({ serviceId: api.id })).serviceId).toBe(api.id);
		const eu = await t.services.regions.create(ADMIN, { name: "EU" });
		await expect(create({ serviceId: api.id })).rejects.toThrow(
			ALERT_SOURCE_REGIONS_REQUIRED,
		);
		await expect(
			create({ serviceId: api.id, regionIds: ["reg_missing"] }),
		).rejects.toBeInstanceOf(NotFoundError);
		const saved = await create({ serviceId: api.id, regionIds: [eu.id] });
		expect(saved.regionIds).toEqual([eu.id]);
		await expect(create({ serviceId: api.id, regionIds: [] })).rejects.toThrow(
			ALERT_SOURCE_REGIONS_REQUIRED,
		);
	});

	it("changes the given fields and removes the cleared fields", async () => {
		const { t, integration } = await setup();
		const api = await t.services.catalog.create(EDITOR, { name: "API" });
		const eu = await t.services.regions.create(ADMIN, { name: "EU" });
		const source = await t.services.alertSources.create(ADMIN, {
			name: "Grafana",
			integrationId: integration.id,
			serviceId: api.id,
			regionIds: [eu.id],
			...INCIDENT,
			notifySubscribers: true,
		});
		const service = t.services.alertSources;
		const kept = await service.update(ADMIN, source.id, { name: "Grafana 2" });
		expect(kept).toMatchObject({
			name: "Grafana 2",
			serviceId: api.id,
			regionIds: [eu.id],
			notifySubscribers: true,
			revision: 2,
		});
		const cleared = await service.update(ADMIN, source.id, {
			revision: 2,
			route: "none",
			serviceId: "",
			regionIds: [],
			publicTitle: null,
			publicMessage: "",
			notifySubscribers: false,
			defaultPriority: "low",
			rules: RESOLVE_RULES,
		});
		expect(cleared).toMatchObject({ route: "none", defaultPriority: "low" });
		for (const key of [
			"serviceId",
			"regionIds",
			"publicTitle",
			"publicMessage",
			"notifySubscribers",
		]) {
			expect(cleared).not.toHaveProperty(key);
		}
		const back = await service.update(ADMIN, source.id, {
			serviceId: api.id,
			regionIds: [eu.id],
			...INCIDENT,
			notifySubscribers: true,
		});
		expect(back).toMatchObject({ serviceId: api.id, notifySubscribers: true });
		await expect(
			service.update(ADMIN, source.id, { revision: 1, name: "Old" }),
		).rejects.toThrow(ALERT_SOURCE_CHANGED);
		await expect(
			service.update(ADMIN, source.id, { publicTitle: null }),
		).rejects.toThrow(ALERT_PUBLIC_TEXT_REQUIRED);
	});

	it("refuses a change when the source changed after the check", async () => {
		const { t, integration } = await setup();
		const source = await addSource(t, integration.id);
		const service = t.services.alertSources;
		const original = service.mutate.bind(service);
		vi.spyOn(service, "mutate").mockImplementationOnce(async (id, change) => {
			await original(id, (current) => ({ ...current, revision: 5 }));
			return original(id, change);
		});
		await expect(
			service.update(ADMIN, source.id, { revision: 1, name: "X" }),
		).rejects.toThrow(ALERT_SOURCE_CHANGED);
		t.control.locked.add("alert_sources");
		await expect(
			service.update(ADMIN, source.id, { name: "Y" }),
		).rejects.toBeInstanceOf(ConflictError);
	});

	it("replaces the address and removes a source", async () => {
		const { t, integration } = await setup();
		const source = await addSource(t, integration.id);
		const next = await t.services.alertSources.regenerateAddress(
			ADMIN,
			source.id,
		);
		expect(next.addressToken).not.toBe(source.addressToken);
		expect(
			await t.services.alertSources.findByAddress(
				integration,
				`${source.addressToken}@${DOMAIN}`,
			),
		).toBeUndefined();
		await t.services.alertSources.remove(ADMIN, source.id);
		await expect(
			t.services.alertSources.get(ADMIN, source.id),
		).rejects.toBeInstanceOf(NotFoundError);
		await expect(
			t.services.alertSources.remove(ADMIN, source.id),
		).rejects.toBeInstanceOf(NotFoundError);
		expect(await t.services.alertSources.find(source.id)).toBeUndefined();
	});

	it("lists only the sources of a provider that exists", async () => {
		const { t, integration } = await setup();
		const source = await addSource(t, integration.id);
		expect(
			(await t.services.alertSources.list(ADMIN)).map((s) => s.id),
		).toEqual([source.id]);
		expect(
			(await t.services.alertSources.get(ADMIN, source.id)).address,
		).toContain(DOMAIN);
		await t.store.delete("alert_integrations", integration.id);
		expect(await t.services.alertSources.list(ADMIN)).toEqual([]);
		await expect(
			t.services.alertSources.get(ADMIN, source.id),
		).rejects.toBeInstanceOf(NotFoundError);
	});

	it("refuses more than the maximum count", async () => {
		const { t, integration } = await setup();
		for (let i = 0; i < MAX_ALERT_SOURCES; i++) {
			await addSource(t, integration.id);
		}
		await expect(addSource(t, integration.id)).rejects.toThrow(
			ALERT_SOURCE_LIMIT_REACHED,
		);
	});

	it("records a throttled source once a minute at most", async () => {
		const { t, integration } = await setup();
		const source = await addSource(t, integration.id);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await t.services.alertSources.noteThrottled(source.id, "rate");
		t.clock.advance(1000);
		await t.services.alertSources.noteThrottled(source.id, "open_limit");
		expect(await t.services.alertSources.find(source.id)).toMatchObject({
			throttledReason: "rate",
			throttledAt: "2026-11-02T12:00:00.000Z",
		});
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});
});
