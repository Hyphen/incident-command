import type { z } from "zod";
import type {
	Alert,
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

/** The `data` of an alert event. The description is clipped. */
export interface AlertEventData {
	id: string;
	title: string;
	description: string;
	status: Alert["status"];
	priority: Alert["priority"];
	source: { id: string; name: string };
	serviceId: string | null;
	incidentId: string | null;
	draftId: string | null;
	firstSeenAt: string;
	lastSeenAt: string;
	resolvedAt: string | null;
	eventCount: number;
	/** The alert page in the portal, or null when the site URL is not set. */
	url: string | null;
}

export const ALERT_EVENT_DESCRIPTION_MAX = 2000;

export function alertEventData(
	alert: Alert,
	siteUrl: string | undefined,
): AlertEventData {
	return {
		id: alert.id,
		title: alert.title,
		description: alert.description.slice(0, ALERT_EVENT_DESCRIPTION_MAX),
		status: alert.status,
		priority: alert.priority,
		source: { id: alert.sourceId, name: alert.sourceName },
		serviceId: alert.serviceId ?? null,
		incidentId: alert.incidentId ?? null,
		draftId: alert.draftId ?? null,
		firstSeenAt: alert.firstSeenAt,
		lastSeenAt: alert.lastSeenAt,
		resolvedAt: alert.resolvedAt ?? null,
		eventCount: alert.eventCount,
		url: siteUrl
			? `${siteUrl.replace(/\/+$/, "")}/manage/alerts/${alert.id}`
			: null,
	};
}
