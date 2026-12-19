import { createId, createToken } from "../crypto";
import { DEFAULT_ALERT_RULES } from "../domain/alert-rules";
import { can } from "../domain/permissions";
import {
	type CreateAlertSourceInput,
	createAlertSourceSchema,
	type UpdateAlertSourceInput,
	updateAlertSourceSchema,
} from "../domain/schemas";
import type {
	Actor,
	AlertIntegration,
	AlertSource,
	MemberActor,
	PublicAlertSource,
} from "../domain/types";
import {
	ConflictError,
	NotFoundError,
	PermissionDeniedError,
	ValidationError,
} from "../errors";
import type { ServiceCatalog } from "./catalog";
import {
	authorRef,
	iso,
	parse,
	requirePermission,
	type ServiceContext,
} from "./context";
import type { RegionService } from "./regions";

export const MAX_ALERT_SOURCES = 50;
export const ALERT_SOURCE_CHANGED =
	"Somebody else changed the alert source. Reload the page.";
export const ALERT_SOURCE_LIMIT_REACHED = `You can add a maximum of ${MAX_ALERT_SOURCES} alert sources.`;
export const ALERT_PUBLIC_TEXT_REQUIRED =
	"Write the public title and the public message for the incident.";
export const ALERT_RESOLVE_NEEDS_KEY =
	'A resolve rule needs a deduplication key. Select a key that is not "Each email".';
export const ALERT_SOURCE_REGIONS_REQUIRED =
	"Select one or more regions of the service. For all regions, select all regions.";

/** The length of the local part of a source address. */
export const ADDRESS_TOKEN_LENGTH = 24;
const ADDRESS_TOKEN = /^[0-9a-z]{24}$/;
const MAX_WRITE_ATTEMPTS = 5;
const NOTE_INTERVAL_MS = 60 * 1000;

/** The actor of the drafts and the incidents that a source creates. */
export function sourceActor(
	source: Pick<AlertSource, "id" | "name">,
): MemberActor {
	return {
		type: "system",
		id: source.id,
		name: `Alert source: ${source.name}`,
		role: "editor",
	};
}

/** The parts of a source that decide what a new alert does. */
type RouteFields = Pick<
	AlertSource,
	| "route"
	| "publicTitle"
	| "publicMessage"
	| "notifySubscribers"
	| "serviceId"
	| "regionIds"
>;

/**
 * Addresses that turn each email into an alert. The address is
 * `<token>@<domain of the integration>`.
 */
export class AlertSourceService {
	private readonly ctx: ServiceContext;
	private readonly catalog: ServiceCatalog;
	private readonly regions: RegionService;
	private readonly lastThrottle = new Map<string, number>();

	constructor(
		ctx: ServiceContext,
		catalog: ServiceCatalog,
		regions: RegionService,
	) {
		this.ctx = ctx;
		this.catalog = catalog;
		this.regions = regions;
	}

	async list(actor: Actor): Promise<PublicAlertSource[]> {
		requirePermission(actor, "alerts.sources.read");
		const [sources, integrations] = await Promise.all([
			this.ctx.store.find("alert_sources", { sort: [{ field: "createdAt" }] }),
			this.ctx.store.find("alert_integrations"),
		]);
		const byId = new Map(integrations.map((row) => [row.id, row]));
		return sources.flatMap((source) => {
			const integration = byId.get(source.integrationId);
			return integration ? [toPublic(source, integration)] : [];
		});
	}

	async get(actor: Actor, id: string): Promise<PublicAlertSource> {
		requirePermission(actor, "alerts.sources.read");
		const source = await this.load(id);
		return toPublic(source, await this.integration(source.integrationId));
	}

	async create(
		actor: Actor,
		input: CreateAlertSourceInput,
	): Promise<PublicAlertSource> {
		requirePermission(actor, "alerts.sources.manage");
		const data = parse(createAlertSourceSchema, input);
		if ((await this.ctx.store.count("alert_sources")) >= MAX_ALERT_SOURCES) {
			throw new ValidationError(ALERT_SOURCE_LIMIT_REACHED);
		}
		const integration = await this.integration(data.integrationId);
		const now = iso(this.ctx.now());
		const source: AlertSource = {
			id: createId("als"),
			name: data.name,
			integrationId: integration.id,
			addressToken: createToken(ADDRESS_TOKEN_LENGTH),
			enabled: data.enabled ?? true,
			defaultPriority: data.defaultPriority,
			rules: data.rules ?? DEFAULT_ALERT_RULES,
			route: data.route,
			revision: 1,
			version: 1,
			createdBy: authorRef(actor),
			createdAt: now,
			updatedAt: now,
		};
		setOptional(source, "serviceId", data.serviceId);
		if (data.regionIds && data.regionIds.length > 0) {
			source.regionIds = data.regionIds;
		}
		setOptional(source, "publicTitle", data.publicTitle);
		setOptional(source, "publicMessage", data.publicMessage);
		if (data.notifySubscribers) {
			source.notifySubscribers = true;
		}
		await this.checkRoute(actor, source);
		await this.ctx.store.insert("alert_sources", source);
		return toPublic(source, integration);
	}

	async update(
		actor: Actor,
		id: string,
		input: UpdateAlertSourceInput,
	): Promise<PublicAlertSource> {
		requirePermission(actor, "alerts.sources.manage");
		const data = parse(updateAlertSourceSchema, input);
		const current = await this.load(id);
		if (data.revision !== undefined && data.revision !== current.revision) {
			throw new ConflictError(ALERT_SOURCE_CHANGED);
		}
		const change = (source: AlertSource): AlertSource => {
			const next: AlertSource = {
				...source,
				name: data.name ?? source.name,
				enabled: data.enabled ?? source.enabled,
				defaultPriority: data.defaultPriority ?? source.defaultPriority,
				rules: data.rules ?? source.rules,
				route: data.route ?? source.route,
				revision: source.revision + 1,
			};
			patchOptional(next, "serviceId", data.serviceId);
			patchOptional(next, "publicTitle", data.publicTitle);
			patchOptional(next, "publicMessage", data.publicMessage);
			if (data.regionIds !== undefined) {
				if (data.regionIds.length > 0) {
					next.regionIds = data.regionIds;
				} else {
					delete next.regionIds;
				}
			}
			if (data.notifySubscribers !== undefined) {
				if (data.notifySubscribers) {
					next.notifySubscribers = true;
				} else {
					delete next.notifySubscribers;
				}
			}
			return next;
		};
		await this.checkRoute(actor, change(current));
		const saved = await this.mutate(id, (source) => {
			if (data.revision !== undefined && data.revision !== source.revision) {
				throw new ConflictError(ALERT_SOURCE_CHANGED);
			}
			return change(source);
		});
		return toPublic(saved, await this.integration(saved.integrationId));
	}

	/** Replaces the address. The old address stops at once. */
	async regenerateAddress(
		actor: Actor,
		id: string,
	): Promise<PublicAlertSource> {
		requirePermission(actor, "alerts.sources.manage");
		const saved = await this.mutate(id, (source) => ({
			...source,
			addressToken: createToken(ADDRESS_TOKEN_LENGTH),
			revision: source.revision + 1,
		}));
		return toPublic(saved, await this.integration(saved.integrationId));
	}

	/** Removes a source. Its alerts stay and keep the name of the source. */
	async remove(actor: Actor, id: string): Promise<void> {
		requirePermission(actor, "alerts.sources.manage");
		if (!(await this.ctx.store.delete("alert_sources", id))) {
			throw new NotFoundError("Alert source", id);
		}
	}

	// ---- ingestion (no actor) ------------------------------------------------------

	/**
	 * The enabled source of one recipient address. The local part is the token,
	 * or the text after its last `+`.
	 */
	async findByAddress(
		integration: Pick<AlertIntegration, "id" | "domain">,
		address: string,
	): Promise<AlertSource | undefined> {
		const at = address.lastIndexOf("@");
		const domain = address.slice(at + 1).toLowerCase();
		if (at < 1 || domain !== integration.domain) {
			return undefined;
		}
		const local = address.slice(0, at).toLowerCase();
		const token = local.slice(local.lastIndexOf("+") + 1);
		if (!ADDRESS_TOKEN.test(token)) {
			return undefined;
		}
		const [source] = await this.ctx.store.find(
			"alert_sources",
			{
				where: [{ field: "addressToken", op: "eq", value: token }],
				limit: 1,
			},
			{ consistent: true },
		);
		return source?.integrationId === integration.id && source.enabled
			? source
			: undefined;
	}

	/** Reads a source for the ingestion. */
	async find(id: string): Promise<AlertSource | undefined> {
		return this.ctx.store.get("alert_sources", id, { consistent: true });
	}

	/** Records that the server dropped emails of a source. One write each minute at most. */
	async noteThrottled(
		id: string,
		reason: NonNullable<AlertSource["throttledReason"]>,
	): Promise<void> {
		const now = this.ctx.now().getTime();
		if (now - (this.lastThrottle.get(id) ?? 0) < NOTE_INTERVAL_MS) {
			return;
		}
		this.lastThrottle.set(id, now);
		console.warn(`[alerts] dropped an email of ${id}: ${reason}`);
		await this.mutate(id, (source) => ({
			...source,
			throttledAt: iso(new Date(now)),
			throttledReason: reason,
		}));
	}

	/** Changes a source with optimistic concurrency. For the alert service. */
	async mutate(
		id: string,
		change: (current: AlertSource) => AlertSource,
	): Promise<AlertSource> {
		for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
			const current = await this.load(id);
			const saved = await this.ctx.store.update(
				"alert_sources",
				{
					...change(current),
					version: current.version + 1,
					updatedAt: iso(this.ctx.now()),
				},
				{ where: [{ field: "version", op: "eq", value: current.version }] },
			);
			if (saved) {
				return saved;
			}
		}
		throw new ConflictError(ALERT_SOURCE_CHANGED);
	}

	// ---- internals -------------------------------------------------------------------

	/**
	 * A source acts with the rights of an editor. The person who saves it must
	 * have the rights that its route uses, so a source cannot publish for an
	 * agent that cannot publish.
	 */
	private async checkRoute(
		actor: Actor,
		source: RouteFields & Pick<AlertSource, "rules">,
	): Promise<void> {
		if (source.rules.resolve && source.rules.dedup.mode === "message") {
			throw new ValidationError(ALERT_RESOLVE_NEEDS_KEY);
		}
		const required =
			source.route === "incident"
				? (["incidents.publish"] as const)
				: source.route === "draft"
					? (["drafts.write"] as const)
					: [];
		const permissions = [
			...required,
			...(source.route === "incident" && source.notifySubscribers
				? (["notifications.send"] as const)
				: []),
		];
		for (const permission of permissions) {
			if (!can(actor, permission)) {
				throw new PermissionDeniedError(
					`The route of this source needs the permission "${permission}".`,
					permission,
				);
			}
		}
		if (
			source.route === "incident" &&
			(!source.publicTitle || !source.publicMessage)
		) {
			throw new ValidationError(ALERT_PUBLIC_TEXT_REQUIRED);
		}
		if (source.serviceId) {
			await this.catalog.get(source.serviceId);
		} else if (source.regionIds) {
			throw new ValidationError("Select a service before you select regions.");
		}
		for (const regionId of source.regionIds ?? []) {
			await this.regions.get(regionId);
		}
		if (
			source.serviceId &&
			!source.regionIds &&
			(await this.ctx.store.count("regions")) > 0
		) {
			throw new ValidationError(ALERT_SOURCE_REGIONS_REQUIRED);
		}
	}

	private async integration(id: string): Promise<AlertIntegration> {
		const integration = await this.ctx.store.get("alert_integrations", id);
		if (!integration) {
			throw new NotFoundError("Email provider", id);
		}
		return integration;
	}

	private async load(id: string): Promise<AlertSource> {
		const source = await this.ctx.store.get("alert_sources", id, {
			consistent: true,
		});
		if (!source) {
			throw new NotFoundError("Alert source", id);
		}
		return source;
	}
}

function toPublic(
	source: AlertSource,
	integration: AlertIntegration,
): PublicAlertSource {
	const { version, ...rest } = source;
	return {
		...rest,
		address: `${source.addressToken}@${integration.domain}`,
		provider: integration.provider,
	};
}

type OptionalText = "serviceId" | "publicTitle" | "publicMessage";

function setOptional(
	source: AlertSource,
	key: OptionalText,
	value: string | undefined,
): void {
	if (value !== undefined) {
		source[key] = value;
	}
}

function patchOptional(
	source: AlertSource,
	key: OptionalText,
	value: string | null | undefined,
): void {
	if (value === null) {
		delete source[key];
	} else if (value !== undefined) {
		source[key] = value;
	}
}
