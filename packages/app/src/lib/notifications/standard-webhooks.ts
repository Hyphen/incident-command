import { createHmac, randomBytes } from "node:crypto";

/** The prefix of a signing secret, as the Standard Webhooks specification gives it. */
export const WEBHOOK_SECRET_PREFIX = "whsec_";

/** A new signing secret: `whsec_` and 24 random bytes in base64. */
export function createWebhookSecret(): string {
	return `${WEBHOOK_SECRET_PREFIX}${randomBytes(24).toString("base64")}`;
}

/**
 * Signs one request as the Standard Webhooks specification tells. The key is
 * the base64 text after `whsec_`. The signed content is
 * `<id>.<timestamp>.<body>`. The result is `v1,<base64 HMAC-SHA256>`.
 */
export function signWebhook(
	secret: string,
	id: string,
	timestampSeconds: number,
	body: string,
): string {
	const key = Buffer.from(secret.slice(WEBHOOK_SECRET_PREFIX.length), "base64");
	const signature = createHmac("sha256", key)
		.update(`${id}.${timestampSeconds}.${body}`)
		.digest("base64");
	return `v1,${signature}`;
}

/**
 * The headers of one attempt. Each secret adds one signature, so a receiver
 * with the old secret can verify the request after a rotation.
 */
export function webhookHeaders(
	secrets: readonly string[],
	id: string,
	now: Date,
	body: string,
): Record<string, string> {
	const timestamp = Math.floor(now.getTime() / 1000);
	return {
		"content-type": "application/json",
		"user-agent": "incident-command",
		"webhook-id": id,
		"webhook-timestamp": String(timestamp),
		"webhook-signature": secrets
			.map((secret) => signWebhook(secret, id, timestamp, body))
			.join(" "),
	};
}
