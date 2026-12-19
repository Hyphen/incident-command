import type {
	WebhookDeliveryEvent,
	WebhookDeliveryState,
	WebhookFailure,
} from "./types";

/** The name and the description of each webhook event in the portal. */
export const WEBHOOK_EVENT_TEXT: Record<
	WebhookDeliveryEvent,
	{ label: string; description: string }
> = {
	"incident.created_v1": {
		label: "Incident created",
		description: "A person or an agent declares an incident.",
	},
	"incident.updated_v1": {
		label: "Incident updated",
		description:
			"An incident gets a post that does not resolve it, or a change to its details.",
	},
	"incident.resolved_v1": {
		label: "Incident resolved",
		description: "A post resolves an incident.",
	},
	"incident.deleted_v1": {
		label: "Incident deleted",
		description: "A person removes an incident from the status page.",
	},
	"maintenance.scheduled_v1": {
		label: "Maintenance scheduled",
		description: "A person or an agent schedules maintenance.",
	},
	"maintenance.updated_v1": {
		label: "Maintenance updated",
		description:
			"A maintenance gets a post that does not complete it, or a change to its details.",
	},
	"maintenance.completed_v1": {
		label: "Maintenance completed",
		description: "A post completes a maintenance.",
	},
	"maintenance.deleted_v1": {
		label: "Maintenance deleted",
		description: "A person removes a maintenance from the status page.",
	},
	"service.status_changed_v1": {
		label: "Service status changed",
		description: "The status of a service changes.",
	},
	"alert.fired_v1": {
		label: "Alert fired",
		description: "An email to an alert source creates a new alert.",
	},
	"alert.resolved_v1": {
		label: "Alert resolved",
		description: "An email or a person resolves an alert.",
	},
	"webhook.test_v1": {
		label: "Test event",
		description: "A person sends a test event from the portal.",
	},
};

/** The label of a webhook delivery state in the portal. */
export const WEBHOOK_STATE_LABELS: Record<WebhookDeliveryState, string> = {
	pending: "Waiting",
	sending: "In progress",
	succeeded: "Delivered",
	failed: "Failed",
};

const WEBHOOK_FAILURE_TEXT: Record<
	Exclude<WebhookFailure, "status">,
	string
> = {
	timeout: "The endpoint did not answer in 10 seconds.",
	network: "The server could not connect to the endpoint.",
	private_address:
		"The URL leads to a private network address. The webhook channel does not allow private addresses.",
	secret:
		"The server could not decrypt the signing secret. Make sure that ENCRYPTION_KEY did not change.",
	interrupted:
		"The server stopped before it recorded a result. It is possible that the endpoint got the event.",
	endpoint_disabled:
		"The endpoint is disabled. The server did not send the event.",
};

/** The cause of a failed webhook attempt, in portal text. */
export function webhookFailureText(
	error: WebhookFailure,
	responseStatus?: number,
): string {
	return error === "status"
		? `The endpoint answered with status ${responseStatus}.`
		: WEBHOOK_FAILURE_TEXT[error];
}
