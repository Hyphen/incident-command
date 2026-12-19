import type { InboundEmail } from "../domain/types";
import { verifyWebhook } from "../notifications/standard-webhooks";
import {
	type AdapterResult,
	cleanMessageId,
	htmlToText,
	type InboundAdapter,
	parseAddresses,
} from "./inbound-email";

/** The Receiving API of Resend. The email id is a UUID that the adapter checks. */
export const RESEND_API_URL = "https://api.resend.com/emails/receiving/";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

interface ReceivedEvent {
	type?: unknown;
	created_at?: unknown;
	data?: { email_id?: unknown };
}

interface ReceivedEmail {
	from?: string;
	to?: string[];
	cc?: string[];
	received_for?: string[];
	subject?: string;
	text?: string | null;
	html?: string | null;
	message_id?: string;
	created_at?: string;
	attachments?: unknown[];
}

function strings(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === "string")
		: [];
}

function str(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/**
 * Resend inbound: an `email.received` webhook that Svix signs. The webhook has
 * only metadata, so the adapter gets the content from the Receiving API.
 */
export const resendAdapter: InboundAdapter = async (request, ctx) => {
	const id = request.headers.get("svix-id");
	const timestamp = request.headers.get("svix-timestamp");
	const signature = request.headers.get("svix-signature");
	const { apiKey, signingSecret } = ctx.integration.secrets;
	if (!id || !timestamp || !signature) {
		return { kind: "rejected", reason: "signature" };
	}
	const body = request.body.toString("utf8");
	const verdict = verifyWebhook(
		[signingSecret as string],
		id,
		timestamp,
		body,
		signature,
		ctx.now,
	);
	if (verdict !== "ok") {
		return { kind: "rejected", reason: verdict };
	}
	let event: ReceivedEvent;
	try {
		event = JSON.parse(body) as ReceivedEvent;
	} catch {
		return { kind: "rejected", reason: "format" };
	}
	if (event?.type !== "email.received") {
		return { kind: "handled", note: "not_an_email" };
	}
	const emailId = event.data?.email_id;
	if (typeof emailId !== "string" || !UUID.test(emailId)) {
		return { kind: "rejected", reason: "format" };
	}
	let response: Awaited<ReturnType<typeof ctx.http>>;
	try {
		response = await ctx.http({
			url: `${RESEND_API_URL}${emailId.toLowerCase()}`,
			headers: {
				authorization: `Bearer ${apiKey as string}`,
				accept: "application/json",
			},
			timeoutMs: FETCH_TIMEOUT_MS,
			maxBytes: MAX_RESPONSE_BYTES,
		});
	} catch {
		return { kind: "retry", reason: "content_fetch" };
	}
	if (response.status === 401 || response.status === 403) {
		return { kind: "retry", reason: "credentials" };
	}
	if (response.status === 404) {
		return { kind: "handled", note: "not_an_email" };
	}
	let received: ReceivedEmail;
	try {
		if (response.status !== 200) {
			throw new Error("status");
		}
		received = JSON.parse(response.body) as ReceivedEmail;
	} catch {
		return { kind: "retry", reason: "content_fetch" };
	}
	const messageId = cleanMessageId(received.message_id);
	const email: InboundEmail = {
		provider: "resend",
		deliveryKey: `r:${emailId.toLowerCase()}`,
		providerRef: emailId.toLowerCase(),
		recipients: parseAddresses([
			...strings(received.received_for),
			...strings(received.to),
			...strings(received.cc),
		]),
		from: str(received.from),
		subject: str(received.subject),
		text: received.text?.trim()
			? received.text
			: htmlToText(received.html ?? ""),
		receivedAt:
			str(received.created_at) ||
			str(event.created_at) ||
			ctx.now.toISOString(),
		attachmentCount: Array.isArray(received.attachments)
			? received.attachments.length
			: 0,
	};
	if (messageId) {
		email.messageId = messageId;
	}
	return { kind: "email", email } satisfies AdapterResult;
};
