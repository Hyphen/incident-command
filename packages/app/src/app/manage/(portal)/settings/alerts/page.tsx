import type { Metadata } from "next";
import Link from "next/link";
import {
	createAlertIntegrationAction,
	createAlertSourceAction,
} from "@/app/manage/actions";
import { AlertSourceFields } from "@/components/manage/alert-source-fields";
import { CreateAlertIntegrationForm } from "@/components/manage/create-alert-integration-form";
import { SettingsTabs } from "@/components/manage/settings-tabs";
import { type FlashParams, ManagePage } from "@/components/manage/shell";
import {
	buttonClass,
	Card,
	EmptyState,
	Field,
	Select,
} from "@/components/manage/ui";
import { SubmitButton } from "@/components/submit-button";
import { requireMember } from "@/lib/auth";
import {
	ALERT_ROUTE_TEXT,
	INBOUND_PROVIDER_LABELS,
} from "@/lib/domain/alert-text";
import type { PublicAlertIntegration } from "@/lib/domain/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Alerts" };

function IntegrationState({
	integration,
}: {
	integration: PublicAlertIntegration;
}) {
	if (!integration.enabled) {
		return <span className="text-xs text-muted">Disabled</span>;
	}
	if (!integration.credentialsReadable) {
		return <span className="text-xs text-major">Secrets do not decrypt</span>;
	}
	if (integration.provider === "ses" && !integration.confirmedAt) {
		return (
			<span className="text-xs text-degraded">
				Waits for the SNS subscription
			</span>
		);
	}
	if (integration.provider === "sendgrid" && !integration.options.publicKey) {
		return <span className="text-xs text-degraded">No signature check</span>;
	}
	return <span className="text-xs text-operational">Enabled</span>;
}

export default async function AlertSettingsPage({
	searchParams,
}: {
	searchParams: Promise<FlashParams>;
}) {
	const flash = await searchParams;
	const { actor, services, app } = await requireMember("admin");
	const [integrations, sources, catalog, regions] = await Promise.all([
		services.alertIntegrations.list(actor),
		services.alertSources.list(actor),
		services.catalog.list({ includeHidden: true }),
		services.regions.list(),
	]);
	const canStoreSecrets = services.alertIntegrations.canStoreSecrets;
	return (
		<ManagePage title="Settings" flash={flash} health={app.store.health}>
			<SettingsTabs active="alerts" />
			<p className="text-sm text-muted">
				A monitor sends an email to the address of an alert source. An email
				provider receives the email and sends it to this server, which records
				an alert.{" "}
				<a
					href="https://incident-command.org/docs/reference/inbound-email/"
					className="underline hover:text-fg"
					rel="noreferrer"
					target="_blank"
				>
					Read the setup steps
				</a>
				.
			</p>
			{!canStoreSecrets && (
				<p
					role="alert"
					className="rounded-lg border border-degraded/40 bg-degraded/10 px-4 py-3 text-sm"
				>
					ENCRYPTION_KEY is not set, so this server cannot save the API key of a
					Resend integration. SendGrid and Amazon SES do not need it.
				</p>
			)}
			<Card title="Alert sources">
				{sources.length === 0 ? (
					<EmptyState>No alert sources yet.</EmptyState>
				) : (
					<ul className="divide-y divide-border">
						{sources.map((source) => (
							<li
								key={source.id}
								className="flex flex-wrap items-center justify-between gap-3 py-3"
							>
								<div className="min-w-0">
									<Link
										href={`/manage/settings/alerts/sources/${source.id}`}
										className="block truncate font-medium hover:underline"
									>
										{source.name}
									</Link>
									<p className="truncate font-mono text-xs text-muted">
										{source.address}
									</p>
								</div>
								<span className="text-xs text-muted">
									{source.enabled
										? ALERT_ROUTE_TEXT[source.route].label
										: "Disabled"}
								</span>
							</li>
						))}
					</ul>
				)}
			</Card>
			{integrations.length > 0 && (
				<Card title="Add an alert source">
					<form action={createAlertSourceAction} className="space-y-4">
						<Field label="Email provider" htmlFor="new-source-integration">
							<Select id="new-source-integration" name="integrationId">
								{integrations.map((integration) => (
									<option key={integration.id} value={integration.id}>
										{integration.name} ({integration.domain})
									</option>
								))}
							</Select>
						</Field>
						<AlertSourceFields
							idPrefix="new-source"
							services={catalog}
							regions={regions}
						/>
						<SubmitButton className={buttonClass.primary}>
							Add alert source
						</SubmitButton>
					</form>
				</Card>
			)}
			<Card title="Email providers">
				{integrations.length === 0 ? (
					<EmptyState>
						No email providers yet. Add one before you add an alert source.
					</EmptyState>
				) : (
					<ul className="divide-y divide-border">
						{integrations.map((integration) => (
							<li
								key={integration.id}
								className="flex flex-wrap items-center justify-between gap-3 py-3"
							>
								<div className="min-w-0">
									<Link
										href={`/manage/settings/alerts/integrations/${integration.id}`}
										className="block truncate font-medium hover:underline"
									>
										{integration.name}
									</Link>
									<p className="text-xs text-muted">
										{INBOUND_PROVIDER_LABELS[integration.provider]} ·{" "}
										{integration.domain}
									</p>
								</div>
								<IntegrationState integration={integration} />
							</li>
						))}
					</ul>
				)}
			</Card>
			<Card
				title="Add an email provider"
				description="The page shows the URL for the provider one time, after you add it."
			>
				<CreateAlertIntegrationForm
					action={createAlertIntegrationAction}
					canStoreSecrets={canStoreSecrets}
				/>
			</Card>
		</ManagePage>
	);
}
