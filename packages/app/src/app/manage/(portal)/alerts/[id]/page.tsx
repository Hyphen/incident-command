import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
	createAlertDraftAction,
	resolveAlertAction,
} from "@/app/manage/actions";
import {
	AlertPriorityBadge,
	AlertStatusBadge,
} from "@/components/manage/alert-badges";
import { type FlashParams, ManagePage } from "@/components/manage/shell";
import { buttonClass, Card, EmptyState } from "@/components/manage/ui";
import { SubmitButton } from "@/components/submit-button";
import { LocalTime } from "@/components/time";
import { requireMember } from "@/lib/auth";
import {
	ALERT_OUTCOME_LABELS,
	INBOUND_PROVIDER_LABELS,
} from "@/lib/domain/alert-text";
import { can } from "@/lib/domain/permissions";
import { isAppError } from "@/lib/errors";
import { draftPath } from "@/lib/services/drafts";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Alert" };

export default async function AlertPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<FlashParams>;
}) {
	const { id } = await params;
	const flash = await searchParams;
	const { actor, services, app } = await requireMember();
	const { alert, events } = await services.alerts
		.get(actor, id)
		.catch((error: unknown) => {
			if (isAppError(error) && error.code === "not_found") {
				notFound();
			}
			throw error;
		});
	const service = alert.serviceId
		? (await services.catalog.list({ includeHidden: true })).find(
				(candidate) => candidate.id === alert.serviceId,
			)
		: undefined;
	const canManage = can(actor, "alerts.manage");
	return (
		<ManagePage title="Alert" flash={flash} health={app.store.health}>
			<p className="text-sm">
				<Link href="/manage/alerts" className="text-muted hover:text-fg">
					← Alerts
				</Link>
			</p>
			<Card
				title={alert.title}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<AlertPriorityBadge priority={alert.priority} />
						<AlertStatusBadge status={alert.status} />
					</div>
				}
			>
				<dl className="grid gap-2 text-sm sm:grid-cols-[max-content_1fr] sm:gap-x-4">
					<dt className="text-muted">Source</dt>
					<dd>
						{alert.sourceName} ({INBOUND_PROVIDER_LABELS[alert.provider]})
					</dd>
					<dt className="text-muted">Service</dt>
					<dd>
						{alert.serviceId ? (service?.name ?? "Removed service") : "None"}
					</dd>
					<dt className="text-muted">First email</dt>
					<dd>
						<LocalTime iso={alert.firstSeenAt} />
					</dd>
					<dt className="text-muted">Last email</dt>
					<dd>
						<LocalTime iso={alert.lastSeenAt} /> ({alert.eventCount}{" "}
						{alert.eventCount === 1 ? "email" : "emails"})
					</dd>
					{alert.resolvedAt && (
						<>
							<dt className="text-muted">Resolved</dt>
							<dd>
								<LocalTime iso={alert.resolvedAt} />
								{alert.resolvedBy && <> by {alert.resolvedBy.name}</>}
							</dd>
						</>
					)}
					{alert.incidentId && (
						<>
							<dt className="text-muted">Incident</dt>
							<dd>
								<Link
									href={`/manage/incidents/${alert.incidentId}`}
									className="underline hover:text-fg"
								>
									Open the incident
								</Link>
							</dd>
						</>
					)}
					{alert.draftId && (
						<>
							<dt className="text-muted">Draft</dt>
							<dd>
								<Link
									href={draftPath(alert.draftId)}
									className="underline hover:text-fg"
								>
									Open the draft
								</Link>
							</dd>
						</>
					)}
				</dl>
				{alert.routingError && (
					<p role="alert" className="mt-4 text-sm text-major">
						The server could not create the draft or the incident:{" "}
						{alert.routingError}
					</p>
				)}
				<p className="mt-4 text-xs text-muted">
					The text below comes from an email of a third party.
				</p>
				<pre className="mt-1 max-h-96 overflow-auto rounded-md bg-bg p-3 font-sans text-sm break-words whitespace-pre-wrap">
					{alert.description || "(no text)"}
				</pre>
				{canManage && (
					<div className="mt-4 flex flex-wrap gap-2">
						{alert.status === "firing" && (
							<form action={resolveAlertAction}>
								<input type="hidden" name="id" value={alert.id} />
								<SubmitButton className={buttonClass.primary}>
									Resolve
								</SubmitButton>
							</form>
						)}
						{!alert.draftId && !alert.incidentId && (
							<form action={createAlertDraftAction}>
								<input type="hidden" name="id" value={alert.id} />
								<SubmitButton className={buttonClass.secondary}>
									Create a draft incident
								</SubmitButton>
							</form>
						)}
					</div>
				)}
			</Card>
			<Card
				title="Emails"
				description="The newest 20 emails of this alert. The server keeps each email for 30 days."
			>
				{events.length === 0 ? (
					<EmptyState>No emails are kept for this alert.</EmptyState>
				) : (
					<ul className="divide-y divide-border">
						{events.map((event) => (
							<li key={event.id} className="space-y-1 py-3 text-sm">
								<p className="font-medium break-words">
									{event.subject || "(no subject)"}
								</p>
								<p className="text-xs text-muted">
									<LocalTime iso={event.receivedAt} /> ·{" "}
									{event.from || "unknown sender"} ·{" "}
									{ALERT_OUTCOME_LABELS[event.outcome]}
									{event.attachmentCount > 0 &&
										` · ${event.attachmentCount} attachments dropped`}
								</p>
							</li>
						))}
					</ul>
				)}
			</Card>
		</ManagePage>
	);
}
