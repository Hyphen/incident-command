import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
	deleteWebhookEndpointAction,
	sendTestWebhookAction,
	updateWebhookEndpointAction,
	webhookSecretAction,
} from "@/app/manage/actions";
import { ConfirmButton } from "@/components/manage/confirm-button";
import { type FlashParams, ManagePage } from "@/components/manage/shell";
import { buttonClass, Card, Checkbox } from "@/components/manage/ui";
import { WebhookDeliveryList } from "@/components/manage/webhook-delivery-list";
import { WebhookEndpointFields } from "@/components/manage/webhook-endpoint-fields";
import { WebhookEndpointState } from "@/components/manage/webhook-endpoint-state";
import { WebhookSecret } from "@/components/manage/webhook-secret";
import { SubmitButton } from "@/components/submit-button";
import { requireMember } from "@/lib/auth";
import { isAppError } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Webhook endpoint" };

export default async function WebhookEndpointPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<FlashParams & { page?: string }>;
}) {
	const { id } = await params;
	const query = await searchParams;
	const requested = Number(query.page);
	const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
	const { actor, services, app } = await requireMember("admin");
	const endpoint = await services.webhooks
		.get(actor, id)
		.catch((error: unknown) => {
			if (isAppError(error) && error.code === "not_found") {
				notFound();
			}
			throw error;
		});
	const log = await services.webhooks.deliveries(actor, id, {
		page: page - 1,
	});
	const path = `/manage/settings/webhooks/${endpoint.id}`;
	return (
		<ManagePage
			title="Webhook endpoint"
			flash={query}
			health={app.store.health}
		>
			<p className="text-sm">
				<Link
					href="/manage/settings/webhooks"
					className="text-muted hover:text-fg"
				>
					← Webhooks
				</Link>
			</p>
			<Card
				title={endpoint.url}
				actions={<WebhookEndpointState endpoint={endpoint} />}
			>
				<form action={updateWebhookEndpointAction} className="space-y-4">
					<input type="hidden" name="id" value={endpoint.id} />
					<input type="hidden" name="revision" value={endpoint.revision} />
					<WebhookEndpointFields
						idPrefix="webhook"
						url={endpoint.url}
						description={endpoint.description}
						eventTypes={endpoint.eventTypes}
					/>
					<Checkbox
						name="enabled"
						label="Send events to this endpoint"
						defaultChecked={endpoint.enabled}
					/>
					<SubmitButton className={buttonClass.primary}>Save</SubmitButton>
				</form>
			</Card>
			<Card
				title="Signing secret"
				description="Verify the webhook-signature header of each request with this secret."
			>
				<WebhookSecret action={webhookSecretAction} endpointId={endpoint.id} />
			</Card>
			<Card
				title="Deliveries"
				description="The server keeps each delivery for 30 days. It retries a failed delivery for approximately 24 hours."
				actions={
					<form action={sendTestWebhookAction}>
						<input type="hidden" name="id" value={endpoint.id} />
						<SubmitButton className={buttonClass.secondary}>
							Send test event
						</SubmitButton>
					</form>
				}
			>
				<WebhookDeliveryList deliveries={log.deliveries} />
				{(page > 1 || log.hasMore) && (
					<nav className="mt-4 flex justify-between text-sm">
						{page > 1 ? (
							<Link href={`${path}?page=${page - 1}`} className="underline">
								Newer
							</Link>
						) : (
							<span />
						)}
						{log.hasMore && (
							<Link href={`${path}?page=${page + 1}`} className="underline">
								Older
							</Link>
						)}
					</nav>
				)}
			</Card>
			<Card title="Remove the endpoint">
				<form action={deleteWebhookEndpointAction}>
					<input type="hidden" name="id" value={endpoint.id} />
					<ConfirmButton
						message={`Remove ${endpoint.url}? It stops getting events, and its delivery log is deleted.`}
					>
						Remove endpoint
					</ConfirmButton>
				</form>
			</Card>
		</ManagePage>
	);
}
