import {
	createWebhookSecret,
	signWebhook,
	webhookHeaders,
} from "@/lib/notifications/standard-webhooks";

// The example of the Standard Webhooks specification. Svix and incident.io use the same values.
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const ID = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const TIMESTAMP = 1614265330;
const BODY = '{"test": 2432232314}';
const SIGNATURE = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";

describe("Standard Webhooks signing", () => {
	it("gives the signature of the published example", () => {
		expect(signWebhook(SECRET, ID, TIMESTAMP, BODY)).toBe(SIGNATURE);
	});

	it("puts one signature for each secret in the headers", () => {
		const other = createWebhookSecret();
		const headers = webhookHeaders(
			[SECRET, other],
			ID,
			new Date(TIMESTAMP * 1000 + 999),
			BODY,
		);
		expect(headers).toEqual({
			"content-type": "application/json",
			"user-agent": "incident-command",
			"webhook-id": ID,
			"webhook-timestamp": String(TIMESTAMP),
			"webhook-signature": `${SIGNATURE} ${signWebhook(other, ID, TIMESTAMP, BODY)}`,
		});
	});
});
