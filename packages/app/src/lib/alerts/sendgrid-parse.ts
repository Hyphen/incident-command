import { createHash, createPublicKey, createVerify } from "node:crypto";
import type { InboundEmail } from "../domain/types";
import {
	type AdapterResult,
	cleanMessageId,
	headerValue,
	htmlToText,
	type InboundAdapter,
	parseAddresses,
} from "./inbound-email";

export const SENDGRID_SIGNATURE_HEADER =
	"x-twilio-email-event-webhook-signature";
export const SENDGRID_TIMESTAMP_HEADER =
	"x-twilio-email-event-webhook-timestamp";
/**
 * The oldest signed request that the server accepts. SendGrid retries for 72
 * hours, and the docs do not tell if a retry gets a new timestamp.
 */
export const SENDGRID_MAX_AGE_MS = 73 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 5 * 60 * 1000;

/**
 * Verifies the ECDSA signature of SendGrid over the timestamp and the raw
 * body. The key is the base64 DER public key of the security policy.
 */
export function verifySendGridSignature(
	publicKey: string,
	signature: string,
	timestamp: string,
	body: Buffer,
): boolean {
	const key = createPublicKey({
		key: Buffer.from(publicKey, "base64"),
		format: "der",
		type: "spki",
	});
	return createVerify("sha256")
		.update(timestamp)
		.update(body)
		.verify({ key, dsaEncoding: "der" }, signature, "base64");
}

function text(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === "string" ? value : "";
}

function envelopeRecipients(value: string): string[] {
	try {
		const envelope = JSON.parse(value) as { to?: unknown };
		return Array.isArray(envelope.to)
			? envelope.to.filter(
					(entry): entry is string => typeof entry === "string",
				)
			: [];
	} catch {
		return [];
	}
}

/**
 * SendGrid Inbound Parse: a multipart form POST. In raw mode the field
 * `email` holds the full MIME message.
 */
export const sendgridAdapter: InboundAdapter = async (request, ctx) => {
	const publicKey = ctx.integration.options.publicKey;
	if (publicKey) {
		const signature = request.headers.get(SENDGRID_SIGNATURE_HEADER);
		const timestamp = request.headers.get(SENDGRID_TIMESTAMP_HEADER);
		if (!signature || !timestamp) {
			return { kind: "rejected", reason: "signature" };
		}
		const sentAt = Number(timestamp) * 1000;
		const age = ctx.now.getTime() - sentAt;
		if (
			!Number.isFinite(sentAt) ||
			age > SENDGRID_MAX_AGE_MS ||
			age < -MAX_FUTURE_MS
		) {
			return { kind: "rejected", reason: "timestamp" };
		}
		if (
			!verifySendGridSignature(publicKey, signature, timestamp, request.body)
		) {
			return { kind: "rejected", reason: "signature" };
		}
	}
	let form: FormData;
	try {
		form = await new Response(new Uint8Array(request.body), {
			headers: { "content-type": request.headers.get("content-type") ?? "" },
		}).formData();
	} catch {
		return { kind: "rejected", reason: "format" };
	}
	let attachmentCount = 0;
	for (const value of form.values()) {
		if (typeof value !== "string") {
			attachmentCount++;
		}
	}
	const envelope = envelopeRecipients(text(form, "envelope"));
	let from: string;
	let subject: string;
	let body: string;
	let messageId: string | undefined;
	let to: string[];
	const raw = form.get("email");
	if (typeof raw === "string" && raw !== "") {
		const { parseMime } = await import("./mime");
		let parsed: Awaited<ReturnType<typeof parseMime>>;
		try {
			parsed = await parseMime(Buffer.from(raw, "utf8"));
		} catch {
			// A message above the parser limits. A retry fails the same way.
			return { kind: "rejected", reason: "format" };
		}
		({ from, subject, messageId } = parsed);
		body = parsed.text;
		to = parsed.to;
		attachmentCount += parsed.attachmentCount;
	} else {
		from = text(form, "from");
		subject = text(form, "subject");
		body = text(form, "text") || htmlToText(text(form, "html"));
		messageId = headerValue(text(form, "headers"), "message-id");
		to = [text(form, "to"), text(form, "cc")];
	}
	const id = cleanMessageId(messageId);
	const email: InboundEmail = {
		provider: "sendgrid",
		deliveryKey: id
			? `m:${id}`
			: `h:${createHash("sha256").update(`${from}\n${subject}\n${body}`).digest("hex")}`,
		recipients: parseAddresses([...envelope, ...to]),
		from,
		subject,
		text: body,
		receivedAt: ctx.now.toISOString(),
		attachmentCount,
	};
	if (id) {
		email.messageId = id;
	}
	return { kind: "email", email } satisfies AdapterResult;
};
