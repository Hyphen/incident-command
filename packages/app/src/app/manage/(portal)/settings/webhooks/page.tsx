import type { Metadata } from "next";
import Link from "next/link";
import { createWebhookEndpointAction } from "@/app/manage/actions";
import { CreateWebhookForm } from "@/components/manage/create-webhook-form";
import { SettingsTabs } from "@/components/manage/settings-tabs";
import { type FlashParams, ManagePage } from "@/components/manage/shell";
import { Card, EmptyState } from "@/components/manage/ui";
import { WebhookEndpointState } from "@/components/manage/webhook-endpoint-state";
import { LocalTime } from "@/components/time";
import { requireMember } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Webhooks" };

export default async function WebhooksSettingsPage({
	searchParams,
}: {
	searchParams: Promise<FlashParams>;
}) {
	const flash = await searchParams;
	const { actor, services, app } = await requireMember("admin");
	const endpoints = await services.webhooks.list(actor);
	const canStoreSecrets = services.webhooks.canStoreSecrets;
	return (
		<ManagePage title="Settings" flash={flash} health={app.store.health}>
			<SettingsTabs active="webhooks" />
			<p className="text-sm text-muted">
				An endpoint gets a signed request for each event that it selects. Use it
				to connect your own tools. A person who wants status updates uses a{" "}
				<Link href="/manage/subscribers" className="underline hover:text-fg">
					webhook subscription
				</Link>{" "}
				instead.{" "}
				<a
					href="https://incident-command.org/docs/reference/event-webhooks/"
					className="underline hover:text-fg"
					rel="noreferrer"
					target="_blank"
				>
					Read the event reference
				</a>
				.
			</p>
			{!canStoreSecrets && (
				<p
					role="alert"
					className="rounded-lg border border-degraded/40 bg-degraded/10 px-4 py-3 text-sm"
				>
					ENCRYPTION_KEY is not set, so this server cannot save signing secrets.
					Set ENCRYPTION_KEY to a long random value (for example the output of{" "}
					<code>openssl rand -base64 32</code>) in the secrets of your platform,
					then restart the server.
				</p>
			)}
			<Card title="Endpoints">
				{endpoints.length === 0 ? (
					<EmptyState>No endpoints yet.</EmptyState>
				) : (
					<ul className="divide-y divide-border">
						{endpoints.map((endpoint) => (
							<li
								key={endpoint.id}
								className="flex flex-wrap items-center justify-between gap-3 py-3"
							>
								<div className="min-w-0">
									<Link
										href={`/manage/settings/webhooks/${endpoint.id}`}
										className="block truncate font-medium hover:underline"
									>
										{endpoint.url}
									</Link>
									<p className="text-xs text-muted">
										{endpoint.description && <>{endpoint.description} · </>}
										{endpoint.eventTypes.length}{" "}
										{endpoint.eventTypes.length === 1 ? "event" : "events"}
										{endpoint.lastSuccessAt && (
											<>
												{" "}
												· Last delivery{" "}
												<LocalTime iso={endpoint.lastSuccessAt} />
											</>
										)}
									</p>
								</div>
								<WebhookEndpointState endpoint={endpoint} />
							</li>
						))}
					</ul>
				)}
			</Card>
			{canStoreSecrets && (
				<Card
					title="Add an endpoint"
					description="The page shows the signing secret after you add the endpoint."
				>
					<CreateWebhookForm action={createWebhookEndpointAction} />
				</Card>
			)}
		</ManagePage>
	);
}
