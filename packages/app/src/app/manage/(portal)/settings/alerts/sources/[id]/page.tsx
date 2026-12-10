import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
	deleteAlertSourceAction,
	regenerateAlertAddressAction,
	updateAlertSourceAction,
} from "@/app/manage/actions";
import { AlertSourceFields } from "@/components/manage/alert-source-fields";
import { ConfirmButton } from "@/components/manage/confirm-button";
import { CopyButton } from "@/components/manage/copy-button";
import { type FlashParams, ManagePage } from "@/components/manage/shell";
import { buttonClass, Card, Checkbox } from "@/components/manage/ui";
import { SubmitButton } from "@/components/submit-button";
import { LocalTime } from "@/components/time";
import { requireMember } from "@/lib/auth";
import { INBOUND_PROVIDER_LABELS } from "@/lib/domain/alert-text";
import { isAppError } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Alert source" };

export default async function AlertSourcePage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<FlashParams>;
}) {
	const { id } = await params;
	const flash = await searchParams;
	const { actor, services, app } = await requireMember("admin");
	const source = await services.alertSources
		.get(actor, id)
		.catch((error: unknown) => {
			if (isAppError(error) && error.code === "not_found") {
				notFound();
			}
			throw error;
		});
	const [catalog, regions] = await Promise.all([
		services.catalog.list({ includeHidden: true }),
		services.regions.list(),
	]);
	return (
		<ManagePage title="Alert source" flash={flash} health={app.store.health}>
			<p className="text-sm">
				<Link
					href="/manage/settings/alerts"
					className="text-muted hover:text-fg"
				>
					← Alerts
				</Link>
			</p>
			<Card
				title="Address"
				description={`Send alert emails to this address. ${INBOUND_PROVIDER_LABELS[source.provider]} receives them.`}
			>
				<div className="flex gap-2">
					<code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-bg px-3 py-2 font-mono text-xs">
						{source.address}
					</code>
					<CopyButton value={source.address} />
				</div>
				{source.throttledAt && (
					<p className="mt-3 text-xs text-degraded">
						The server dropped emails of this source at{" "}
						<LocalTime iso={source.throttledAt} />:{" "}
						{source.throttledReason === "rate"
							? "more than 60 emails in one minute."
							: "too many firing alerts."}
					</p>
				)}
				<form action={regenerateAlertAddressAction} className="mt-4">
					<input type="hidden" name="id" value={source.id} />
					<ConfirmButton
						className={buttonClass.secondary}
						message="Make a new address? The old address stops at once."
					>
						Make a new address
					</ConfirmButton>
				</form>
			</Card>
			<Card title={source.name}>
				<form action={updateAlertSourceAction} className="space-y-4">
					<input type="hidden" name="id" value={source.id} />
					<input type="hidden" name="revision" value={source.revision} />
					<AlertSourceFields
						idPrefix="source"
						source={source}
						services={catalog}
						regions={regions}
					/>
					<Checkbox
						name="enabled"
						label="Record alerts from this address"
						defaultChecked={source.enabled}
					/>
					<SubmitButton className={buttonClass.primary}>Save</SubmitButton>
				</form>
			</Card>
			<Card title="Remove the source">
				<form action={deleteAlertSourceAction}>
					<input type="hidden" name="id" value={source.id} />
					<ConfirmButton
						message={`Remove ${source.name}? Its address stops at once. Its alerts stay.`}
					>
						Remove source
					</ConfirmButton>
				</form>
			</Card>
		</ManagePage>
	);
}
