import type {
	AlertEventOutcome,
	AlertPriority,
	AlertRoute,
	AlertStatus,
	InboundProvider,
	InboundRejection,
} from "./types";

export const INBOUND_PROVIDER_LABELS: Record<InboundProvider, string> = {
	sendgrid: "SendGrid Inbound Parse",
	resend: "Resend",
	ses: "Amazon SES",
};

export const ALERT_STATUS_LABELS: Record<AlertStatus, string> = {
	firing: "Firing",
	resolved: "Resolved",
};

export const ALERT_PRIORITY_LABELS: Record<AlertPriority, string> = {
	critical: "Critical",
	high: "High",
	medium: "Medium",
	low: "Low",
};

export const ALERT_ROUTE_TEXT: Record<
	AlertRoute,
	{ label: string; description: string }
> = {
	none: {
		label: "Only record the alert",
		description: "The alert shows on the Alerts page. Nothing else occurs.",
	},
	draft: {
		label: "Create a draft incident",
		description:
			"A person reviews the draft before the status page shows it. One draft at a time for each source.",
	},
	incident: {
		label: "Publish an incident",
		description:
			"The status page shows an incident with the public text of the source. One incident at a time for each source.",
	},
};

export const ALERT_OUTCOME_LABELS: Record<AlertEventOutcome, string> = {
	received: "Received",
	fired: "New alert",
	deduplicated: "Added to the alert",
	resolved: "Resolved the alert",
	no_match: "No firing alert to resolve",
	dropped: "Dropped by the limit",
};

/** The text that the portal shows for the last refused request. */
export const INBOUND_REJECTION_TEXT: Record<InboundRejection, string> = {
	signature: "The signature of the request was not valid.",
	timestamp: "The timestamp of the request was too old or in the future.",
	topic: "The SNS topic of the request is not the saved topic.",
	certificate: "The signing certificate of the SNS message was not valid.",
	format: "The request did not have the expected format.",
	too_large: "The request was larger than the limit.",
	content_fetch: "The server could not get the email from the provider.",
	credentials:
		"The provider refused the API key, or the saved secrets do not decrypt with the current ENCRYPTION_KEY.",
};
