import type { InboundEmail } from "../domain/types";
import {
	type AdapterResult,
	cleanMessageId,
	type InboundAdapter,
	parseAddresses,
} from "./inbound-email";
import {
	SNS_MESSAGE_TYPES,
	type SnsMessage,
	snsHost,
	topicRegion,
	verifySnsMessage,
} from "./sns-signature";

interface SesNotification {
	notificationType?: string;
	content?: string;
	mail?: {
		messageId?: string;
		timestamp?: string;
		source?: string;
		commonHeaders?: { subject?: string; from?: string[]; to?: string[] };
	};
	receipt?: {
		recipients?: string[];
		spamVerdict?: { status?: string };
		virusVerdict?: { status?: string };
		action?: { encoding?: string };
	};
}

const SUBSCRIBE_TIMEOUT_MS = 10_000;
const SUBSCRIBE_MAX_BYTES = 64 * 1024;

function isSnsMessage(value: unknown): value is SnsMessage {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const message = value as Record<string, unknown>;
	return (
		SNS_MESSAGE_TYPES.includes(message.Type as SnsMessage["Type"]) &&
		[
			"MessageId",
			"TopicArn",
			"Message",
			"Timestamp",
			"Signature",
			"SigningCertURL",
		].every((key) => typeof message[key] === "string") &&
		(message.SignatureVersion === "1" || message.SignatureVersion === "2")
	);
}

/**
 * Amazon SES receiving: a receipt rule publishes each email to an SNS topic,
 * and SNS posts to the route. The adapter verifies the SNS signature,
 * confirms the subscription of the saved topic, and parses the MIME content.
 */
export const sesAdapter: InboundAdapter = async (request, ctx) => {
	let message: unknown;
	try {
		message = JSON.parse(request.body.toString("utf8"));
	} catch {
		return { kind: "rejected", reason: "format" };
	}
	if (!isSnsMessage(message)) {
		return { kind: "rejected", reason: "format" };
	}
	const topicArn = ctx.integration.options.topicArn as string;
	if (message.TopicArn !== topicArn) {
		return { kind: "rejected", reason: "topic" };
	}
	let verdict: Awaited<ReturnType<typeof verifySnsMessage>>;
	try {
		verdict = await verifySnsMessage(message, ctx.http, ctx.now);
	} catch {
		return { kind: "retry", reason: "certificate" };
	}
	if (verdict !== "ok") {
		return { kind: "rejected", reason: verdict };
	}
	if (message.Type === "SubscriptionConfirmation") {
		const target = snsHost(message.SubscribeURL ?? "");
		if (!target || target.region !== topicRegion(topicArn)) {
			return { kind: "rejected", reason: "format" };
		}
		try {
			const response = await ctx.http({
				url: message.SubscribeURL as string,
				timeoutMs: SUBSCRIBE_TIMEOUT_MS,
				maxBytes: SUBSCRIBE_MAX_BYTES,
			});
			if (response.status !== 200) {
				throw new Error("status");
			}
		} catch {
			return { kind: "retry", reason: "content_fetch" };
		}
		await ctx.setConfirmed(true);
		return { kind: "handled", note: "subscription_confirmed" };
	}
	if (message.Type === "UnsubscribeConfirmation") {
		await ctx.setConfirmed(false);
		return { kind: "handled", note: "unsubscribed" };
	}
	let notification: SesNotification;
	try {
		notification = JSON.parse(message.Message) as SesNotification;
		if (typeof notification !== "object" || notification === null) {
			throw new Error("not an object");
		}
	} catch {
		return { kind: "rejected", reason: "format" };
	}
	const { mail, receipt, content } = notification;
	if (
		notification.notificationType !== "Received" ||
		!content ||
		!mail?.messageId
	) {
		return { kind: "handled", note: "not_an_email" };
	}
	if (receipt?.virusVerdict?.status === "FAIL") {
		return { kind: "handled", note: "virus" };
	}
	if (receipt?.spamVerdict?.status === "FAIL") {
		return { kind: "handled", note: "spam" };
	}
	const raw =
		receipt?.action?.encoding?.toUpperCase() === "BASE64"
			? Buffer.from(content, "base64")
			: Buffer.from(content, "utf8");
	const { parseMime } = await import("./mime");
	let parsed: Awaited<ReturnType<typeof parseMime>>;
	try {
		parsed = await parseMime(raw);
	} catch {
		// A message above the parser limits. A retry fails the same way.
		return { kind: "rejected", reason: "format" };
	}
	const messageId = cleanMessageId(parsed.messageId);
	const email: InboundEmail = {
		provider: "ses",
		deliveryKey: `s:${mail.messageId}`,
		providerRef: mail.messageId,
		recipients: parseAddresses([...(receipt?.recipients ?? []), ...parsed.to]),
		from: parsed.from,
		subject: parsed.subject,
		text: parsed.text,
		receivedAt: mail.timestamp ?? ctx.now.toISOString(),
		attachmentCount: parsed.attachmentCount,
	};
	if (messageId) {
		email.messageId = messageId;
	}
	return { kind: "email", email } satisfies AdapterResult;
};
