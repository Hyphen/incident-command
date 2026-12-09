import type { z } from "zod";
import type {
	Incident,
	IncidentUpdate,
	NotificationEvent,
	Region,
	Service,
	ServiceStatus,
	Settings,
	WebhookEventType,
} from "../domain/types";
import {
	publicIncident,
	type publicIncidentSchema,
	type publicUpdateSchema,
} from "../public-api";
import { siteUrlFor } from "./templates";

/** The `data` of an incident or maintenance event. */
export interface IncidentEventData {
	incident: z.infer<typeof publicIncidentSchema>;
	/** The post that caused the event, or null for a change without a post. */
	update: z.infer<typeof publicUpdateSchema> | null;
	services: { id: string; name: string; status: ServiceStatus }[];
	url: string | null;
	page: { name: string; url: string | null };
}

/** The `data` of a deleted incident or maintenance. It has no content. */
export interface DeletedEventData {
	id: string;
	kind: Incident["kind"];
	deletedAt: string;
}

/** The `data` of a service status change. */
export interface ServiceStatusEventData {
	service: {
		id: string;
		name: string;
		group: string | null;
		status: ServiceStatus;
		hidden: boolean;
	};
	previousStatus: ServiceStatus;
	incidentId: string | null;
	changedAt: string;
}

/** The webhook event of a subscriber notification event. */
export function webhookEventFor(event: NotificationEvent): WebhookEventType {
	return `${event}_v1`;
}

/**
 * The `data` of an incident event. Endpoints are for admins, so the data
 * includes hidden services.
 */
export function incidentEventData(input: {
	incident: Incident;
	update: IncidentUpdate | null;
	services: readonly Service[];
	regions: readonly Region[];
	settings: Settings;
	siteUrl?: string;
}): IncidentEventData {
	const { incident, update, settings } = input;
	const base = siteUrlFor(settings, input.siteUrl)?.replace(/\/+$/, "");
	return {
		incident: publicIncident(
			incident,
			new Set(incident.serviceIds),
			input.regions,
		),
		update: update
			? {
					id: update.id,
					title: update.title,
					impact: update.impact,
					status: update.status,
					message: update.message,
					createdAt: update.createdAt,
				}
			: null,
		services: input.services.map(({ id, name, status }) => ({
			id,
			name,
			status,
		})),
		url: base ? `${base}/incidents/${incident.id}` : null,
		page: { name: settings.siteName, url: base ?? null },
	};
}

/**
 * The body of one event, in the shape that the Standard Webhooks
 * specification recommends. `timestamp` is the time of the event.
 */
export function eventBody(
	type: string,
	timestamp: string,
	data: unknown,
): string {
	return JSON.stringify({ type, timestamp, data });
}
