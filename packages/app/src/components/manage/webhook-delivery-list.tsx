import { retryWebhookDeliveryAction } from "@/app/manage/actions";
import { SubmitButton } from "@/components/submit-button";
import { LocalTime } from "@/components/time";
import type { WebhookDelivery } from "@/lib/domain/types";
import {
	WEBHOOK_EVENT_TEXT,
	WEBHOOK_STATE_LABELS,
	webhookFailureText,
} from "@/lib/domain/webhook-text";
import { buttonClass, EmptyState } from "./ui";

const STATE_CLASS: Record<WebhookDelivery["state"], string> = {
	pending: "text-degraded",
	sending: "text-muted",
	succeeded: "text-operational",
	failed: "text-major",
};

/** The delivery log of one endpoint. A failed delivery has a button to send it again. */
export function WebhookDeliveryList({
	deliveries,
}: {
	deliveries: readonly WebhookDelivery[];
}) {
	if (deliveries.length === 0) {
		return <EmptyState>No deliveries yet.</EmptyState>;
	}
	return (
		<ul className="divide-y divide-border">
			{deliveries.map((delivery) => (
				<li key={delivery.id} className="space-y-2 py-3">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="text-sm">
							<p className="font-medium">
								{WEBHOOK_EVENT_TEXT[delivery.eventType].label}{" "}
								<span className={`text-xs ${STATE_CLASS[delivery.state]}`}>
									{WEBHOOK_STATE_LABELS[delivery.state]}
								</span>
							</p>
							<p className="text-xs text-muted">
								<LocalTime iso={delivery.createdAt} /> · {delivery.attempts}{" "}
								{delivery.attempts === 1 ? "attempt" : "attempts"}
								{delivery.nextAttemptAt && (
									<>
										{" "}
										· Next attempt <LocalTime iso={delivery.nextAttemptAt} />
									</>
								)}
							</p>
							{delivery.error && (
								<p className="text-xs text-major">
									{webhookFailureText(delivery.error, delivery.responseStatus)}
								</p>
							)}
						</div>
						{delivery.state === "failed" && (
							<form action={retryWebhookDeliveryAction}>
								<input type="hidden" name="id" value={delivery.id} />
								<input
									type="hidden"
									name="endpointId"
									value={delivery.endpointId}
								/>
								<SubmitButton className={buttonClass.secondary}>
									Send again
								</SubmitButton>
							</form>
						)}
					</div>
					<details className="text-xs">
						<summary className="cursor-pointer text-muted">
							Body · <code>{delivery.id}</code>
						</summary>
						<pre className="mt-2 overflow-x-auto rounded-md bg-surface-muted p-3 font-mono">
							{delivery.body}
						</pre>
					</details>
				</li>
			))}
		</ul>
	);
}
