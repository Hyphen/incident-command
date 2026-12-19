import {
	createWebhookSecret,
	signWebhook,
	verifyWebhook,
	WEBHOOK_TOLERANCE_SECONDS,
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

describe("Standard Webhooks verification", () => {
	const at = (seconds: number) => new Date(seconds * 1000);
	const verify = (
		header: string,
		secrets: string[] = [SECRET],
		timestamp = String(TIMESTAMP),
		now = at(TIMESTAMP),
	) => verifyWebhook(secrets, ID, timestamp, BODY, header, now);

	it("accepts the signature of the published example among other entries", () => {
		expect(verify(SIGNATURE)).toBe("ok");
		expect(verify(`v1a,abc v1,bad ${SIGNATURE}`)).toBe("ok");
		// The second secret of a rotation also verifies.
		expect(verify(SIGNATURE, [createWebhookSecret(), SECRET])).toBe("ok");
	});

	it("refuses a signature that no secret makes", () => {
		expect(verify(SIGNATURE, [createWebhookSecret()])).toBe("signature");
		expect(verify(SIGNATURE.slice(3))).toBe("signature");
		expect(verify("")).toBe("signature");
	});

	it("refuses a timestamp outside the tolerance or in a different format", () => {
		const limit = TIMESTAMP + WEBHOOK_TOLERANCE_SECONDS;
		expect(verify(SIGNATURE, [SECRET], String(TIMESTAMP), at(limit))).toBe(
			"ok",
		);
		expect(verify(SIGNATURE, [SECRET], String(TIMESTAMP), at(limit + 1))).toBe(
			"timestamp",
		);
		expect(
			verify(SIGNATURE, [SECRET], String(TIMESTAMP), at(TIMESTAMP - 301)),
		).toBe("timestamp");
		expect(verify(SIGNATURE, [SECRET], `${TIMESTAMP}.0`)).toBe("timestamp");
	});
});
