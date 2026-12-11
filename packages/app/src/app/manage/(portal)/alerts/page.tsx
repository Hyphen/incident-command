import type { Metadata } from "next";
import Link from "next/link";
import {
	AlertPriorityBadge,
	AlertStatusBadge,
} from "@/components/manage/alert-badges";
import { type FlashParams, ManagePage } from "@/components/manage/shell";
import {
	buttonClass,
	Card,
	EmptyState,
	Field,
	Select,
} from "@/components/manage/ui";
import { LocalTime } from "@/components/time";
import { requireMember } from "@/lib/auth";
import {
	ALERT_PRIORITY_LABELS,
	ALERT_STATUS_LABELS,
	INBOUND_PROVIDER_LABELS,
} from "@/lib/domain/alert-text";
import { can } from "@/lib/domain/permissions";
import {
	ALERT_PRIORITIES,
	ALERT_STATUSES,
	type AlertPriority,
	type AlertStatus,
} from "@/lib/domain/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Alerts" };

type Query = FlashParams & {
	status?: string;
	priority?: string;
	source?: string;
	service?: string;
	page?: string;
};

function pick<T extends string>(
	value: string | undefined,
	values: readonly T[],
) {
	return values.includes(value as T) ? (value as T) : undefined;
}

export default async function AlertsPage({
	searchParams,
}: {
	searchParams: Promise<Query>;
}) {
	const query = await searchParams;
	const { actor, services, app } = await requireMember();
	// Firing alerts are the default view. "all" shows both states.
	const status =
		query.status === "all"
			? undefined
			: (pick<AlertStatus>(query.status, ALERT_STATUSES) ?? "firing");
	const priority = pick<AlertPriority>(query.priority, ALERT_PRIORITIES);
	const requested = Number(query.page);
	const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
	const [result, catalog, sources] = await Promise.all([
		services.alerts.list(actor, {
			status,
			priority,
			sourceId: query.source || undefined,
			serviceId: query.service || undefined,
			page: page - 1,
		}),
		services.catalog.list({ includeHidden: true }),
		can(actor, "alerts.sources.read")
			? services.alertSources.list(actor)
			: Promise.resolve([]),
	]);
	const serviceName = new Map(
		catalog.map((service) => [service.id, service.name]),
	);
	const filters = new URLSearchParams();
	for (const [key, value] of Object.entries({
		status: query.status === "all" ? "all" : status,
		priority,
		source: query.source,
		service: query.service,
	})) {
		if (value) {
			filters.set(key, value);
		}
	}
	const pageLink = (target: number) => {
		const next = new URLSearchParams(filters);
		next.set("page", String(target));
		return `/manage/alerts?${next.toString()}`;
	};
	return (
		<ManagePage title="Alerts" flash={query} health={app.store.health}>
			<form method="get" className="grid gap-3 sm:grid-cols-5 sm:items-end">
				<Field label="Status" htmlFor="filter-status">
					<Select
						id="filter-status"
						name="status"
						defaultValue={query.status === "all" ? "all" : (status as string)}
					>
						{ALERT_STATUSES.map((value) => (
							<option key={value} value={value}>
								{ALERT_STATUS_LABELS[value]}
							</option>
						))}
						<option value="all">All</option>
					</Select>
				</Field>
				<Field label="Priority" htmlFor="filter-priority">
					<Select
						id="filter-priority"
						name="priority"
						defaultValue={priority ?? ""}
					>
						<option value="">All</option>
						{ALERT_PRIORITIES.map((value) => (
							<option key={value} value={value}>
								{ALERT_PRIORITY_LABELS[value]}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Source" htmlFor="filter-source">
					<Select
						id="filter-source"
						name="source"
						defaultValue={query.source ?? ""}
					>
						<option value="">All</option>
						{sources.map((source) => (
							<option key={source.id} value={source.id}>
								{source.name}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Service" htmlFor="filter-service">
					<Select
						id="filter-service"
						name="service"
						defaultValue={query.service ?? ""}
					>
						<option value="">All</option>
						{catalog.map((service) => (
							<option key={service.id} value={service.id}>
								{service.name}
							</option>
						))}
					</Select>
				</Field>
				<button type="submit" className={buttonClass.secondary}>
					Filter
				</button>
			</form>
			<Card>
				{result.alerts.length === 0 ? (
					<EmptyState>No alerts match the filters.</EmptyState>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-left text-sm">
							<thead className="text-xs text-muted">
								<tr>
									<th className="py-2 pr-4 font-medium">Alert</th>
									<th className="py-2 pr-4 font-medium">Created</th>
									<th className="py-2 pr-4 font-medium">Status</th>
									<th className="py-2 pr-4 font-medium">Source</th>
									<th className="py-2 pr-4 font-medium">Priority</th>
									<th className="py-2 font-medium">Service</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border">
								{result.alerts.map((alert) => (
									<tr key={alert.id}>
										<td className="max-w-xs py-3 pr-4">
											<Link
												href={`/manage/alerts/${alert.id}`}
												className="block truncate font-medium hover:underline"
											>
												{alert.title}
											</Link>
											{alert.eventCount > 1 && (
												<span className="text-xs text-muted">
													{alert.eventCount} emails
												</span>
											)}
										</td>
										<td className="py-3 pr-4 whitespace-nowrap text-muted">
											<LocalTime iso={alert.createdAt} />
										</td>
										<td className="py-3 pr-4">
											<AlertStatusBadge status={alert.status} />
										</td>
										<td className="py-3 pr-4">
											<span className="block">{alert.sourceName}</span>
											<span className="text-xs text-muted">
												{INBOUND_PROVIDER_LABELS[alert.provider]}
											</span>
										</td>
										<td className="py-3 pr-4">
											<AlertPriorityBadge priority={alert.priority} />
										</td>
										<td className="py-3 text-muted">
											{alert.serviceId
												? (serviceName.get(alert.serviceId) ??
													"Removed service")
												: "—"}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
				{(page > 1 || result.hasMore) && (
					<nav className="mt-4 flex justify-between text-sm">
						{page > 1 ? (
							<Link href={pageLink(page - 1)} className="underline">
								Newer
							</Link>
						) : (
							<span />
						)}
						{result.hasMore && (
							<Link href={pageLink(page + 1)} className="underline">
								Older
							</Link>
						)}
					</nav>
				)}
			</Card>
		</ManagePage>
	);
}
