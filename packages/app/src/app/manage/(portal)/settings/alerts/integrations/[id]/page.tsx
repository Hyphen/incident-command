import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
	deleteAlertIntegrationAction,
	regenerateAlertUrlAction,
	updateAlertIntegrationAction,
} from "@/app/manage/actions";
import { AlertIntegrationFields } from "@/components/manage/alert-integration-fields";
import { AlertIntegrationUrl } from "@/components/manage/alert-integration-url";
import { ConfirmButton } from "@/components/manage/confirm-button";
import { type FlashParams, ManagePage } from "@/components/manage/shell";
import { buttonClass, Card, Checkbox } from "@/components/manage/ui";
import { SubmitButton } from "@/components/submit-button";
import { LocalTime } from "@/components/time";
import { requireMember } from "@/lib/auth";
import {
	INBOUND_PROVIDER_LABELS,
	INBOUND_REJECTION_TEXT,
} from "@/lib/domain/alert-text";
import type { InboundProvider } from "@/lib/domain/types";
import { isAppError } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Email provider" };

const SETUP: Record<InboundProvider, string[]> = {
	sendgrid: [
		"Add an MX record for the domain that points to mx.sendgrid.net, priority 10.",
		"In SendGrid, open Settings, then Inbound Parse, and add the domain with the URL of this server as the destination.",
		"Recommended: create a security policy with a signature, attach it to the parse setting, and paste its public key on this page.",
	],
	resend: [
		"Use the receiving domain of Resend (<id>.resend.app) or add the MX record of a custom domain.",
		"In Resend, add a webhook with the URL of this server and select the event email.received.",
		"Paste the signing secret of the webhook and an API key that can read received emails on this page.",
	],
	ses: [
		"Verify the domain in Amazon SES and add the MX record of the receiving endpoint of the region.",
		"Make a receipt rule for the domain with an SNS action. Select Base64 encoding.",
		"Subscribe the URL of this server to the topic with the HTTPS protocol. Do not turn on raw message delivery. The server confirms the subscription.",
	],
};

export default async function AlertIntegrationPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<FlashParams>;
}) {
	const { id } = await params;
	const flash = await searchParams;
	const { actor, services, app } = await requireMember("admin");
	const integration = await services.alertIntegrations
		.get(actor, id)
		.catch((error: unknown) => {
			if (isAppError(error) && error.code === "not_found") {
				notFound();
			}
			throw error;
		});
	return (
		<ManagePage title="Email provider" flash={flash} health={app.store.health}>
			<p className="text-sm">
				<Link
					href="/manage/settings/alerts"
					className="text-muted hover:text-fg"
				>
					← Alerts
				</Link>
			</p>
			<Card
				title={`Set up ${INBOUND_PROVIDER_LABELS[integration.provider]}`}
				description="The URL has a secret key. The page showed it when you added the provider. Make a new URL if you do not have it."
			>
				<ol className="list-decimal space-y-2 pl-5 text-sm">
					{SETUP[integration.provider].map((step) => (
						<li key={step}>{step}</li>
					))}
				</ol>
				<dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[max-content_1fr] sm:gap-x-4">
					<dt className="text-muted">Last email</dt>
					<dd>
						{integration.lastReceivedAt ? (
							<LocalTime iso={integration.lastReceivedAt} />
						) : (
							"None yet"
						)}
					</dd>
					{integration.lastRejection && integration.lastRejectedAt && (
						<>
							<dt className="text-muted">Last refused request</dt>
							<dd>
								<LocalTime iso={integration.lastRejectedAt} />:{" "}
								{INBOUND_REJECTION_TEXT[integration.lastRejection]}
							</dd>
						</>
					)}
					{integration.provider === "ses" && (
						<>
							<dt className="text-muted">SNS subscription</dt>
							<dd>
								{integration.confirmedAt ? (
									<>
										Confirmed <LocalTime iso={integration.confirmedAt} />
									</>
								) : (
									"Not confirmed"
								)}
							</dd>
						</>
					)}
				</dl>
				<div className="mt-4">
					<AlertIntegrationUrl
						action={regenerateAlertUrlAction}
						integrationId={integration.id}
					/>
				</div>
			</Card>
			<Card title={integration.name}>
				{!integration.credentialsReadable && (
					<p role="alert" className="mb-4 text-sm text-major">
						The saved secrets do not decrypt with the current ENCRYPTION_KEY.
						Enter them again.
					</p>
				)}
				<form action={updateAlertIntegrationAction} className="space-y-4">
					<input type="hidden" name="id" value={integration.id} />
					<input type="hidden" name="revision" value={integration.revision} />
					<AlertIntegrationFields
						idPrefix="integration"
						provider={integration.provider}
						name={integration.name}
						domain={integration.domain}
						publicKey={integration.options.publicKey}
						topicArn={integration.options.topicArn}
						saved
					/>
					<Checkbox
						name="enabled"
						label="Accept email from this provider"
						defaultChecked={integration.enabled}
					/>
					<SubmitButton className={buttonClass.primary}>Save</SubmitButton>
				</form>
			</Card>
			<Card title="Remove the email provider">
				<form action={deleteAlertIntegrationAction}>
					<input type="hidden" name="id" value={integration.id} />
					<ConfirmButton
						message={`Remove ${integration.name}? The URL stops at once.`}
					>
						Remove email provider
					</ConfirmButton>
				</form>
			</Card>
		</ManagePage>
	);
}
