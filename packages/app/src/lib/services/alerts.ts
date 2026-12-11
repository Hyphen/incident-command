import { createId, sha256 } from "../crypto";
import {
	ALERT_DEDUP_KEY_MAX,
	cleanLine,
	IMPACT_FOR_PRIORITY,
	mapEmail,
} from "../domain/alert-rules";
import { isOpen } from "../domain/status";
import type {
	Actor,
	Alert,
	AlertEvent,
	AlertEventOutcome,
	AlertPriority,
	AlertSource,
	AlertStatus,
	InboundEmail,
	NotificationDraft,
	ServiceRegions,
} from "../domain/types";
import {
	AppError,
	ConflictError,
	errorMessage,
	NotFoundError,
	StoreUnavailableError,
	ValidationError,
} from "../errors";
import { alertEventData } from "../notifications/webhook-events";
import type { Condition } from "../store/types";
import type { AlertSourceService } from "./alert-sources";
import { sourceActor } from "./alert-sources";
import {
	authorRef,
	iso,
	requirePermission,
	type ServiceContext,
} from "./context";
import { type DraftService, requestDraftId } from "./drafts";
import type { IncidentService } from "./incidents";
import type { WebhookService } from "./webhooks";

export const ALERT_PAGE_SIZE = 50;
export const ALERT_ALREADY_RESOLVED = "This alert is already resolved.";
export const ALERT_ALREADY_ROUTED =
	"This alert already has a draft or an incident.";
export const ALERT_CHANGED =
	"Somebody else changed the alert at the same time. Try again.";
/** A source with this count of firing alerts drops new alerts. */
export const MAX_FIRING_ALERTS_PER_SOURCE = 1000;
/** The events (the text of each email) stay for this time. */
export const ALERT_EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** A resolved alert stays for this time after it resolved. */
export const ALERT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** A claim of the routing slot without a target expires after this time. */
export const ROUTING_CLAIM_MS = 2 * 60 * 1000;

const EVENT_TEXT_MAX = 65_536;
const DETAIL_EVENTS = 20;
const MAX_WRITE_ATTEMPTS = 5;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export interface AlertListOptions {
	status?: AlertStatus;
	sourceId?: string;
	priority?: AlertPriority;
	serviceId?: string;
	page?: number;
}

/** One page of alerts, the newest first. */
export interface AlertPage {
	alerts: Alert[];
	page: number;
	hasMore: boolean;
}

/** An alert and its newest events. */
export interface AlertDetail {
	alert: Alert;
	events: AlertEvent[];
}

type RouteTarget = { draftId: string } | { incidentId: string };

/** The key that only one firing alert of a source can hold. */
export function openKeyFor(sourceId: string, dedupKey: string): string {
	return `${sourceId}:${sha256(dedupKey)}`;
}

/** The id of the incident that the route of a source makes for one alert. */
function incidentIdFor(alertId: string): string {
	return `inc_${alertId.slice(4)}`;
}

/** The id of the event of one provider delivery. A retry gets the same id. */
function eventIdFor(sourceId: string, deliveryKey: string): string {
	return `aev_${sha256(JSON.stringify([sourceId, deliveryKey])).slice(0, 32)}`;
}

/** An application error that a person must fix. A store failure is not one. */
function isRoutingProblem(error: unknown): error is AppError {
	return error instanceof AppError && !(error instanceof StoreUnavailableError);
}

/**
 * Alerts from inbound email. An email creates, updates or resolves an alert.
 * A new alert can create a draft or an incident, as its source says.
 */
export class AlertService {
	private readonly ctx: ServiceContext;
	private readonly sources: AlertSourceService;
	private readonly incidents: IncidentService;
	private readonly drafts: DraftService;
	private readonly webhooks: WebhookService;
	private lastPrune = 0;

	constructor(
		ctx: ServiceContext,
		sources: AlertSourceService,
		incidents: IncidentService,
		drafts: DraftService,
		webhooks: WebhookService,
	) {
		this.ctx = ctx;
		this.sources = sources;
		this.incidents = incidents;
		this.drafts = drafts;
		this.webhooks = webhooks;
	}

	async list(actor: Actor, options: AlertListOptions = {}): Promise<AlertPage> {
		requirePermission(actor, "alerts.read");
		await this.prune();
		const where: Condition[] = [];
		for (const field of [
			"status",
			"sourceId",
			"priority",
			"serviceId",
		] as const) {
			const value = options[field];
			if (value) {
				where.push({ field, op: "eq", value });
			}
		}
		const page = Math.max(0, Math.floor(options.page ?? 0));
		const rows = await this.ctx.store.find("alerts", {
			where,
			sort: [{ field: "createdAt", direction: "desc" }],
			offset: page * ALERT_PAGE_SIZE,
			limit: ALERT_PAGE_SIZE + 1,
		});
		return {
			alerts: rows.slice(0, ALERT_PAGE_SIZE),
			page,
			hasMore: rows.length > ALERT_PAGE_SIZE,
		};
	}

	async get(actor: Actor, id: string): Promise<AlertDetail> {
		requirePermission(actor, "alerts.read");
		const alert = await this.load(id);
		const events = await this.ctx.store.find("alert_events", {
			where: [{ field: "alertId", op: "eq", value: id }],
			sort: [{ field: "createdAt", direction: "desc" }],
			limit: DETAIL_EVENTS,
		});
		return { alert, events };
	}

	/** A person or an agent resolves a firing alert. */
	async resolve(actor: Actor, id: string): Promise<Alert> {
		requirePermission(actor, "alerts.manage");
		const saved = await this.change(id, (alert) => {
			if (alert.status === "resolved") {
				throw new ConflictError(ALERT_ALREADY_RESOLVED);
			}
			return this.resolved(alert, actor);
		});
		await this.emit("alert.resolved_v1", saved);
		return saved;
	}

	/** A person makes a draft incident from an alert that has no draft or incident. */
	async createDraft(actor: Actor, id: string): Promise<NotificationDraft> {
		requirePermission(actor, "alerts.manage");
		const alert = await this.load(id);
		if (alert.draftId || alert.incidentId) {
			throw new ValidationError(ALERT_ALREADY_ROUTED);
		}
		const source = await this.sources.find(alert.sourceId);
		const draft = await this.drafts.create(actor, {
			requestId: alert.id,
			...this.draftContent(alert, source),
		});
		await this.change(id, (current) => ({ ...current, draftId: draft.id }));
		return draft;
	}

	/**
	 * Applies one email to the alerts of one source. A provider retry of the
	 * same delivery returns the stored event and changes nothing.
	 */
	async record(source: AlertSource, email: InboundEmail): Promise<AlertEvent> {
		await this.prune();
		const now = iso(this.ctx.now());
		let event = await this.claimEvent(source, email, now);
		if (event.outcome !== "received") {
			return event;
		}
		const mapping = mapEmail(source, email);
		const openKey = openKeyFor(source.id, mapping.dedupKey);
		let outcome: AlertEventOutcome | undefined;
		let alert: Alert | undefined;
		for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS && !outcome; attempt++) {
			const [current] = await this.ctx.store.find(
				"alerts",
				{ where: [{ field: "openKey", op: "eq", value: openKey }], limit: 1 },
				{ consistent: true },
			);
			if (mapping.status === "resolved") {
				if (!current) {
					outcome = "no_match";
					break;
				}
				alert = await this.write(
					{
						...this.resolved(current, sourceActor(source)),
						eventCount: current.eventCount + 1,
						lastSeenAt: now,
						lastEventId: event.id,
					},
					current,
				);
				outcome = alert ? "resolved" : undefined;
			} else if (current?.lastEventId === event.id) {
				// An earlier attempt of this delivery wrote the alert and stopped.
				// When that attempt made the alert, the route and the event run now.
				alert = current;
				outcome = current.eventCount === 1 ? "fired" : "deduplicated";
			} else if (current) {
				alert = await this.write(
					{
						...current,
						eventCount: current.eventCount + 1,
						lastSeenAt: now,
						lastEventId: event.id,
					},
					current,
				);
				outcome = alert ? "deduplicated" : undefined;
			} else if (
				(await this.ctx.store.count("alerts", {
					where: [
						{ field: "sourceId", op: "eq", value: source.id },
						{ field: "status", op: "eq", value: "firing" },
					],
				})) >= MAX_FIRING_ALERTS_PER_SOURCE
			) {
				outcome = "dropped";
				await this.sources.noteThrottled(source.id, "open_limit");
			} else {
				alert = await this.insert(
					source,
					email,
					mapping,
					openKey,
					event.id,
					now,
				);
				outcome = alert ? "fired" : undefined;
			}
		}
		if (!outcome) {
			throw new ConflictError(ALERT_CHANGED);
		}
		if (outcome === "fired") {
			alert = await this.route(source, alert as Alert);
		}
		event = { ...event, outcome, updatedAt: iso(this.ctx.now()) };
		if (alert) {
			event.alertId = alert.id;
		}
		await this.ctx.store.update("alert_events", event);
		if (outcome === "fired") {
			await this.emit("alert.fired_v1", alert as Alert);
		} else if (outcome === "resolved") {
			await this.emit("alert.resolved_v1", alert as Alert);
		}
		return event;
	}

	// ---- internals -------------------------------------------------------------------

	/** Inserts the event of a delivery, or returns the event of an earlier attempt. */
	private async claimEvent(
		source: AlertSource,
		email: InboundEmail,
		now: string,
	): Promise<AlertEvent> {
		const event: AlertEvent = {
			id: eventIdFor(source.id, email.deliveryKey),
			integrationId: source.integrationId,
			sourceId: source.id,
			outcome: "received",
			from: cleanLine(email.from, 320),
			subject: cleanLine(email.subject, 500),
			text: email.text.slice(0, EVENT_TEXT_MAX),
			attachmentCount: email.attachmentCount,
			receivedAt: email.receivedAt,
			createdAt: now,
			updatedAt: now,
		};
		if (email.providerRef) {
			event.providerRef = email.providerRef;
		}
		if (email.messageId) {
			event.messageId = cleanLine(email.messageId, 500);
		}
		try {
			return await this.ctx.store.insert("alert_events", event);
		} catch (error) {
			if (!(error instanceof ConflictError)) {
				throw error;
			}
			// A provider retry, or a server that stopped in the middle of the email.
			return (await this.ctx.store.get("alert_events", event.id, {
				consistent: true,
			})) as AlertEvent;
		}
	}

	private async insert(
		source: AlertSource,
		email: InboundEmail,
		mapping: ReturnType<typeof mapEmail>,
		openKey: string,
		eventId: string,
		now: string,
	): Promise<Alert | undefined> {
		const alert: Alert = {
			id: createId("alr"),
			sourceId: source.id,
			sourceName: source.name,
			provider: email.provider,
			title: mapping.title,
			description: mapping.description,
			status: "firing",
			priority: mapping.priority,
			dedupKey: mapping.dedupKey.slice(0, ALERT_DEDUP_KEY_MAX),
			openKey,
			firstSeenAt: now,
			lastSeenAt: now,
			eventCount: 1,
			lastEventId: eventId,
			version: 1,
			createdAt: now,
			updatedAt: now,
		};
		if (source.serviceId) {
			alert.serviceId = source.serviceId;
		}
		try {
			return await this.ctx.store.insert("alerts", alert);
		} catch (error) {
			if (error instanceof ConflictError) {
				// A different email with the same key won the race. Read it again.
				return undefined;
			}
			throw error;
		}
	}

	private resolved(alert: Alert, by: Actor): Alert {
		const now = iso(this.ctx.now());
		return {
			...alert,
			status: "resolved",
			openKey: `resolved:${alert.id}`,
			resolvedAt: now,
			resolvedBy: authorRef(by),
		};
	}

	/** Writes an alert when nobody changed it since `current`. */
	private async write(next: Alert, current: Alert): Promise<Alert | undefined> {
		return this.ctx.store.update(
			"alerts",
			{ ...next, version: current.version + 1, updatedAt: iso(this.ctx.now()) },
			{ where: [{ field: "version", op: "eq", value: current.version }] },
		);
	}

	private async change(
		id: string,
		change: (current: Alert) => Alert,
	): Promise<Alert> {
		for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
			const current = await this.load(id);
			const saved = await this.write(change(current), current);
			if (saved) {
				return saved;
			}
		}
		throw new ConflictError(ALERT_CHANGED);
	}

	private async load(id: string): Promise<Alert> {
		const alert = await this.ctx.store.get("alerts", id, { consistent: true });
		if (!alert) {
			throw new NotFoundError("Alert", id);
		}
		return alert;
	}

	private draftContent(alert: Alert, source: AlertSource | undefined) {
		return {
			kind: "incident" as const,
			title: alert.title,
			message: alert.description || alert.title,
			impact: IMPACT_FOR_PRIORITY[alert.priority],
			...this.affected(source),
		};
	}

	private affected(source: AlertSource | undefined): {
		serviceIds?: string[];
		serviceRegions?: ServiceRegions[];
	} {
		if (!source?.serviceId) {
			return {};
		}
		return {
			serviceIds: [source.serviceId],
			...(source.regionIds
				? {
						serviceRegions: [
							{ serviceId: source.serviceId, regionIds: source.regionIds },
						],
					}
				: {}),
		};
	}

	/**
	 * Runs the route of the source for a new alert. A source has at most one
	 * open draft or incident: a new alert links to it. A problem that a person
	 * must fix, such as a deleted service, stays on the alert as `routingError`.
	 */
	private async route(source: AlertSource, alert: Alert): Promise<Alert> {
		if (source.route === "none" || alert.draftId || alert.incidentId) {
			return alert;
		}
		try {
			const claimed = await this.claimSlot(source.id, alert);
			if (!claimed) {
				return alert;
			}
			if ("draftId" in claimed || "incidentId" in claimed) {
				return this.link(alert, claimed);
			}
			const target = await this.createTarget(claimed.source, alert);
			await this.sources.mutate(source.id, (current) =>
				current.routing?.alertId === alert.id
					? { ...current, routing: { ...current.routing, ...target } }
					: current,
			);
			const linked = await this.link(alert, target);
			await this.linkWaiting(linked, target);
			return linked;
		} catch (error) {
			if (!isRoutingProblem(error)) {
				throw error;
			}
			await this.sources.mutate(source.id, (current) => {
				if (current.routing?.alertId !== alert.id) {
					return current;
				}
				const next = { ...current };
				delete next.routing;
				return next;
			});
			return this.change(alert.id, (current) => ({
				...current,
				routingError: error.message,
			}));
		}
	}

	/**
	 * Finds the open target of the source, or claims the slot for this alert.
	 * Resolves undefined when a different alert holds a recent claim.
	 */
	private async claimSlot(
		sourceId: string,
		alert: Alert,
	): Promise<RouteTarget | { source: AlertSource } | undefined> {
		for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
			const source = await this.sources.find(sourceId);
			if (!source || source.route === "none") {
				return undefined;
			}
			const routing = source.routing;
			if (routing) {
				const open = await this.openTarget(source, routing);
				if (open) {
					return open;
				}
				const age = this.ctx.now().getTime() - Date.parse(routing.claimedAt);
				const waiting =
					!routing.draftId &&
					!routing.incidentId &&
					routing.alertId !== alert.id &&
					age < ROUTING_CLAIM_MS;
				if (waiting) {
					// The alert that holds the claim links this alert to its target.
					return undefined;
				}
			}
			const saved = await this.ctx.store.update(
				"alert_sources",
				{
					...source,
					routing: { alertId: alert.id, claimedAt: iso(this.ctx.now()) },
					version: source.version + 1,
					updatedAt: iso(this.ctx.now()),
				},
				{ where: [{ field: "version", op: "eq", value: source.version }] },
			);
			if (saved) {
				return { source: saved };
			}
		}
		return undefined;
	}

	/**
	 * The draft or incident of a routing record, while it is open. A claim
	 * without a target can have one: the claim holder made it and then
	 * stopped before it saved the target. Its ids are known from the alert.
	 */
	private async openTarget(
		source: AlertSource,
		routing: NonNullable<AlertSource["routing"]>,
	): Promise<RouteTarget | undefined> {
		const claimOnly = !routing.draftId && !routing.incidentId;
		const draftId = claimOnly
			? requestDraftId(sourceActor(source), routing.alertId)
			: routing.draftId;
		let incidentId = claimOnly
			? incidentIdFor(routing.alertId)
			: routing.incidentId;
		if (draftId) {
			const draft = await this.drafts.find(draftId);
			if (draft?.state === "pending") {
				return { draftId: draft.id };
			}
			if (draft?.state === "approved") {
				incidentId = draft.incidentId;
			} else if (!claimOnly) {
				incidentId = undefined;
			}
		}
		if (!incidentId) {
			return undefined;
		}
		const incident = await this.incidents.find(incidentId, {
			consistent: true,
		});
		return incident && isOpen(incident) ? { incidentId } : undefined;
	}

	private async createTarget(
		source: AlertSource,
		alert: Alert,
	): Promise<RouteTarget> {
		const actor = sourceActor(source);
		if (source.route === "draft") {
			const draft = await this.drafts.create(actor, {
				requestId: alert.id,
				...this.draftContent(alert, source),
			});
			return { draftId: draft.id };
		}
		const id = incidentIdFor(alert.id);
		try {
			await this.incidents.create(
				actor,
				{
					kind: "incident",
					title: source.publicTitle as string,
					message: source.publicMessage as string,
					impact: IMPACT_FOR_PRIORITY[alert.priority],
					notify: source.notifySubscribers === true,
					...this.affected(source),
				},
				{ id, delivery: "background" },
			);
		} catch (error) {
			// The incident exists when an earlier attempt for this alert created it.
			if (
				!(error instanceof ConflictError && (await this.incidents.find(id)))
			) {
				throw error;
			}
		}
		return { incidentId: id };
	}

	private async link(alert: Alert, target: RouteTarget): Promise<Alert> {
		return this.change(alert.id, (current) => ({ ...current, ...target }));
	}

	/**
	 * Links the alerts that waited for the claim of `alert` to its new target.
	 * An alert that read the claim before the target was saved was inserted
	 * before this read, so this read finds it.
	 */
	private async linkWaiting(alert: Alert, target: RouteTarget): Promise<void> {
		const since = Date.parse(alert.createdAt) - ROUTING_CLAIM_MS;
		try {
			const firing = await this.ctx.store.find(
				"alerts",
				{
					where: [
						{ field: "sourceId", op: "eq", value: alert.sourceId },
						{ field: "status", op: "eq", value: "firing" },
					],
				},
				{ consistent: true },
			);
			for (const other of firing) {
				const waiting =
					other.id !== alert.id &&
					!other.draftId &&
					!other.incidentId &&
					!other.routingError &&
					Date.parse(other.createdAt) >= since;
				if (waiting) {
					await this.change(other.id, (current) =>
						current.draftId || current.incidentId
							? current
							: { ...current, ...target },
					);
				}
			}
		} catch (error) {
			console.error(
				`[alerts] failed to link the alerts that waited for ${alert.id}: ${errorMessage(error)}`,
			);
		}
	}

	private async emit(
		type: "alert.fired_v1" | "alert.resolved_v1",
		alert: Alert,
	): Promise<void> {
		await this.webhooks.emit(type, () =>
			alertEventData(alert, this.ctx.config.siteUrl),
		);
	}

	private async prune(): Promise<void> {
		const now = this.ctx.now().getTime();
		if (now - this.lastPrune < PRUNE_INTERVAL_MS) {
			return;
		}
		this.lastPrune = now;
		try {
			await this.ctx.store.deleteMany("alert_events", {
				where: [
					{
						field: "createdAt",
						op: "lt",
						value: iso(new Date(now - ALERT_EVENT_RETENTION_MS)),
					},
				],
			});
			await this.ctx.store.deleteMany("alerts", {
				where: [
					{
						field: "resolvedAt",
						op: "lt",
						value: iso(new Date(now - ALERT_RETENTION_MS)),
					},
				],
			});
		} catch (error) {
			// The next prune, one hour later, tries again.
			console.error(
				`[alerts] failed to remove old alerts: ${errorMessage(error)}`,
			);
		}
	}
}
