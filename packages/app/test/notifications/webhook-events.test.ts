import type { Incident, Settings } from "@/lib/domain/types";
import { incidentEventData } from "@/lib/notifications/webhook-events";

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
