import type { Alert, Incident, Settings } from "@/lib/domain/types";
import {
	ALERT_EVENT_DESCRIPTION_MAX,
	alertEventData,
	incidentEventData,
} from "@/lib/notifications/webhook-events";

describe("incidentEventData", () => {
	it("gives null links when the page has no public URL", () => {
		const incident: Incident = {
			id: "inc_1",
			kind: "incident",
			title: "Errors",
			status: "investigating",
			impact: "minor",
			serviceIds: [],
			updates: [],
			startedAt: "2026-11-02T12:00:00.000Z",
			revision: 1,
			createdBy: { type: "member", id: "mem_1", name: "Ada" },
			createdAt: "2026-11-02T12:00:00.000Z",
			updatedAt: "2026-11-02T12:00:00.000Z",
		};
		const data = incidentEventData({
			incident,
			update: null,
			services: [],
			regions: [],
			settings: { siteName: "Status" } as Settings,
		});
		expect(data.url).toBeNull();
		expect(data.page).toEqual({ name: "Status", url: null });
	});
});

describe("alertEventData", () => {
	const alert: Alert = {
		id: "alr_1",
		sourceId: "als_1",
		sourceName: "Grafana",
		provider: "sendgrid",
		title: "Disk full",
		description: "x".repeat(ALERT_EVENT_DESCRIPTION_MAX + 10),
		status: "firing",
		priority: "high",
		dedupKey: "k",
		openKey: "als_1:k",
		firstSeenAt: "2026-11-02T12:00:00.000Z",
		lastSeenAt: "2026-11-02T12:00:00.000Z",
		eventCount: 1,
		lastEventId: "aev_1",
		version: 1,
		createdAt: "2026-11-02T12:00:00.000Z",
		updatedAt: "2026-11-02T12:00:00.000Z",
	};

	it("links to the portal page and shortens the description", () => {
		const data = alertEventData(alert, "https://status.example.com/");
		expect(data.url).toBe("https://status.example.com/manage/alerts/alr_1");
		expect(data.description).toHaveLength(ALERT_EVENT_DESCRIPTION_MAX);
		expect(data).toMatchObject({
			source: { id: "als_1", name: "Grafana" },
			serviceId: null,
			incidentId: null,
			draftId: null,
			resolvedAt: null,
		});
		expect(alertEventData(alert, undefined).url).toBeNull();
	});
});
