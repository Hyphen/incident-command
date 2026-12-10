import { sesAdapter } from "@/lib/alerts/ses-sns";
import {
	CERT_CACHE_MS,
	CERT_CACHE_SIZE,
	SNS_MAX_AGE_MS,
	verifySnsMessage,
} from "@/lib/alerts/sns-signature";
import { FakeInboundHttp } from "../helpers";
import { adapterContext } from "./adapter-context";
import { nestedMime } from "./nested-mime";
import { signedSnsMessage as signed, snsCertificate } from "./sns-fixture";
import { TOPIC_ARN } from "./support";

const DAY = 24 * 60 * 60 * 1000;
let certificate = "";

beforeAll(() => {
	certificate = snsCertificate().certificate;
});

function setup(now = new Date()) {
	const context = adapterContext({ topicArn: TOPIC_ARN }, {}, now);
	const send = (message: unknown) => {
		const body =
			typeof message === "string" ? message : JSON.stringify(message);
		if (typeof message === "object" && message && "SigningCertURL" in message) {
			context.http.routes.set(
				(message as { SigningCertURL: string }).SigningCertURL,
				{
					status: 200,
					body: certificate,
				},
			);
		}
		return sesAdapter(
			{ headers: new Headers(), body: Buffer.from(body) },
			context.ctx,
		);
	};
	return { ...context, now, send };
}

const MIME = [
	"From: monitor@example.com",
	"To: tok@alerts.example.com",
	"Subject: Disk full",
	"Message-ID: <m1@example.com>",
	"",
	"The disk is full.",
].join("\r\n");

function notification(fields: Record<string, unknown>): string {
	return JSON.stringify({
		notificationType: "Received",
		content: Buffer.from(MIME).toString("base64"),
		mail: { messageId: "ses-1", timestamp: "2026-11-02T11:59:00.000Z" },
		receipt: {
			recipients: ["rcpt@alerts.example.com"],
			action: { type: "SNS", encoding: "BASE64" },
		},
		...fields,
	});
}

describe("sesAdapter", () => {
	it("turns a signed SES notification into an email", async () => {
		const { send, now } = setup();
		const result = await send(
			signed(
				{
					Type: "Notification",
					Subject: "Amazon SES Email Receipt",
					Message: notification({}),
				},
				now,
			),
		);
		expect(result).toEqual({
			kind: "email",
			email: {
				provider: "ses",
				deliveryKey: "s:ses-1",
				providerRef: "ses-1",
				messageId: "m1@example.com",
				recipients: ["rcpt@alerts.example.com", "tok@alerts.example.com"],
				from: "monitor@example.com",
				subject: "Disk full",
				text: "The disk is full.\n",
				receivedAt: "2026-11-02T11:59:00.000Z",
				attachmentCount: 0,
			},
		});
	});

	it("reads UTF-8 content and fills the defaults", async () => {
		const { send, now } = setup();
		const result = await send(
			signed(
				{
					Type: "Notification",
					Message: JSON.stringify({
						notificationType: "Received",
						content: "Subject: Plain\r\n\r\nBody",
						mail: { messageId: "ses-2" },
					}),
				},
				now,
				"1",
			),
		);
		expect(result).toMatchObject({
			kind: "email",
			email: {
				subject: "Plain",
				recipients: [],
				receivedAt: now.toISOString(),
			},
		});
		if (result.kind === "email") expect(result.email.messageId).toBeUndefined();
	});

	it("confirms the subscription of the saved topic", async () => {
		const { send, now, http, confirmed } = setup();
		const subscribe = `https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&Token=t`;
		const message = signed(
			{
				Type: "SubscriptionConfirmation",
				SubscribeURL: subscribe,
				Token: "t",
				Message: "Confirm",
			},
			now,
		);
		expect(await send(message)).toEqual({
			kind: "retry",
			reason: "content_fetch",
		});
		http.routes.set(subscribe, { status: 200, body: "<ok/>" });
		expect(await send(message)).toEqual({
			kind: "handled",
			note: "subscription_confirmed",
		});
		expect(confirmed).toEqual([true]);
		http.routes.set(subscribe, () => {
			throw new Error("timeout");
		});
		expect(await send(message)).toEqual({
			kind: "retry",
			reason: "content_fetch",
		});
		for (const url of [
			"https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription",
			"https://example.com/",
			undefined,
		]) {
			expect(
				await send(
					signed(
						{
							Type: "SubscriptionConfirmation",
							SubscribeURL: url,
							Token: "t",
							Message: "x",
						},
						now,
					),
				),
			).toEqual({ kind: "rejected", reason: "format" });
		}
		expect(
			await send(
				signed(
					{ Type: "UnsubscribeConfirmation", Token: "t", Message: "x" },
					now,
				),
			),
		).toEqual({ kind: "handled", note: "unsubscribed" });
		expect(confirmed).toEqual([true, false]);
	});

	it("refuses a body that is not an SNS message of the saved topic", async () => {
		const { send, now } = setup();
		const valid = signed(
			{ Type: "Notification", Message: notification({}) },
			now,
		);
		expect(await send("not json")).toEqual({
			kind: "rejected",
			reason: "format",
		});
		expect(await send("null")).toEqual({ kind: "rejected", reason: "format" });
		expect(await send({ ...valid, Type: "Other" })).toEqual({
			kind: "rejected",
			reason: "format",
		});
		expect(await send({ ...valid, MessageId: 1 })).toEqual({
			kind: "rejected",
			reason: "format",
		});
		expect(await send({ ...valid, SignatureVersion: "3" })).toEqual({
			kind: "rejected",
			reason: "format",
		});
		expect(
			await send(
				signed(
					{ Type: "Notification", TopicArn: `${TOPIC_ARN}-x`, Message: "{}" },
					now,
				),
			),
		).toEqual({ kind: "rejected", reason: "topic" });
	});

	it("handles a notification that is not an accepted email", async () => {
		const { send, now } = setup();
		const result = (message: string) =>
			send(signed({ Type: "Notification", Message: message }, now));
		expect(await result("not json")).toEqual({
			kind: "rejected",
			reason: "format",
		});
		expect(await result("null")).toEqual({
			kind: "rejected",
			reason: "format",
		});
		// A message that the MIME parser refuses is not sent again.
		expect(
			await result(
				notification({
					content: Buffer.from(nestedMime(40)).toString("base64"),
				}),
			),
		).toEqual({ kind: "rejected", reason: "format" });
		expect(await result(notification({ notificationType: "Bounce" }))).toEqual({
			kind: "handled",
			note: "not_an_email",
		});
		expect(await result(notification({ content: "" }))).toEqual({
			kind: "handled",
			note: "not_an_email",
		});
		expect(await result(notification({ mail: {} }))).toEqual({
			kind: "handled",
			note: "not_an_email",
		});
		expect(
			await result(
				notification({ receipt: { virusVerdict: { status: "FAIL" } } }),
			),
		).toEqual({ kind: "handled", note: "virus" });
		expect(
			await result(
				notification({ receipt: { spamVerdict: { status: "FAIL" } } }),
			),
		).toEqual({ kind: "handled", note: "spam" });
	});

	it("refuses a message with a bad certificate, signature or time", async () => {
		const { send, now, http } = setup();
		const message = signed(
			{ Type: "Notification", Message: notification({}) },
			now,
		);
		for (const url of [
			"https://sns.eu-west-1.amazonaws.com/cert.pem",
			"https://example.com/cert.pem",
			"https://sns.us-east-1.amazonaws.com/cert.txt",
			"https://sns.us-east-1.amazonaws.com/cert.pem?file=other.pem",
			"https://sns.us-east-1.amazonaws.com/cert.pem#part",
		]) {
			expect(
				await send(
					signed(
						{ Type: "Notification", Message: "{}", SigningCertURL: url },
						now,
					),
				),
			).toEqual({
				kind: "rejected",
				reason: "certificate",
			});
		}
		expect(
			await send({ ...message, Message: notification({ content: "x" }) }),
		).toEqual({
			kind: "rejected",
			reason: "signature",
		});
		const old = new Date(now.getTime() - SNS_MAX_AGE_MS - 1000);
		expect(
			await send(signed({ Type: "Notification", Message: "{}" }, old)),
		).toEqual({
			kind: "rejected",
			reason: "timestamp",
		});
		const missing = signed({ Type: "Notification", Message: "{}" }, now);
		expect(
			await sesAdapter(
				{ headers: new Headers(), body: Buffer.from(JSON.stringify(missing)) },
				setup(now).ctx,
			),
		).toEqual({ kind: "retry", reason: "certificate" });
		expect(http.requests.length).toBeGreaterThan(0);
	});

	it("refuses a certificate outside its validity", async () => {
		for (const offset of [-DAY, 3 * DAY]) {
			const { send, now } = setup(new Date(Date.now() + offset));
			expect(
				await send(signed({ Type: "Notification", Message: "{}" }, now)),
			).toEqual({
				kind: "rejected",
				reason: "certificate",
			});
		}
	});
});

describe("verifySnsMessage", () => {
	it("keeps a certificate for one day and a fixed count of certificates", async () => {
		const now = new Date();
		const http = new FakeInboundHttp();
		const message = signed({ Type: "Notification", Message: "{}" }, now);
		http.routes.set(message.SigningCertURL, { status: 200, body: certificate });
		expect(await verifySnsMessage(message, http.fetch, now)).toBe("ok");
		expect(await verifySnsMessage(message, http.fetch, now)).toBe("ok");
		expect(http.requests).toHaveLength(1);
		const later = new Date(now.getTime() + CERT_CACHE_MS);
		await verifySnsMessage(message, http.fetch, later);
		expect(http.requests).toHaveLength(2);
		for (let i = 0; i < CERT_CACHE_SIZE; i++) {
			const other = signed({ Type: "Notification", Message: "{}" }, now);
			http.routes.set(other.SigningCertURL, { status: 200, body: certificate });
			await verifySnsMessage(other, http.fetch, now);
		}
		await verifySnsMessage(message, http.fetch, now);
		expect(http.requests).toHaveLength(3 + CERT_CACHE_SIZE);
	});
});
