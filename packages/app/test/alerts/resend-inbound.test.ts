import { RESEND_API_URL, resendAdapter } from "@/lib/alerts/resend-inbound";
import { adapterContext } from "./adapter-context";
import { resendWebhook, SIGNING_SECRET } from "./support";

const NOW = new Date("2026-11-02T12:00:00.000Z");
const EMAIL_ID = "4EF9A417-02E9-4D39-AD75-9611E0FCC33C";
const URL = `${RESEND_API_URL}${EMAIL_ID.toLowerCase()}`;

function setup() {
	return adapterContext(
		{},
		{ apiKey: "re_key", signingSecret: SIGNING_SECRET },
		NOW,
	);
}

describe("resendAdapter", () => {
	it("verifies the webhook and gets the content from the Receiving API", async () => {
		const { ctx, http } = setup();
		http.routes.set(URL, {
			status: 200,
			body: JSON.stringify({
				from: "Monitor <monitor@example.com>",
				to: ["tok@alerts.example.com"],
				cc: ["copy@alerts.example.com", 3],
				received_for: ["rcpt@alerts.example.com"],
				subject: "Disk full",
				text: "The disk is full.",
				message_id: "<m1@example.com>",
				created_at: "2026-11-02T11:59:00.000Z",
				attachments: [{}, {}],
			}),
		});
		expect(await resendAdapter(resendWebhook(EMAIL_ID, NOW), ctx)).toEqual({
			kind: "email",
			email: {
				provider: "resend",
				deliveryKey: `r:${EMAIL_ID.toLowerCase()}`,
				providerRef: EMAIL_ID.toLowerCase(),
				messageId: "m1@example.com",
				recipients: [
					"rcpt@alerts.example.com",
					"tok@alerts.example.com",
					"copy@alerts.example.com",
				],
				from: "Monitor <monitor@example.com>",
				subject: "Disk full",
				text: "The disk is full.",
				receivedAt: "2026-11-02T11:59:00.000Z",
				attachmentCount: 2,
			},
		});
		expect(http.requests[0]).toMatchObject({
			url: URL,
			headers: { authorization: "Bearer re_key" },
		});
	});

	it("uses defaults for the fields that the API does not give", async () => {
		const { ctx, http } = setup();
		http.routes.set(URL, {
			status: 200,
			body: JSON.stringify({ html: "<p>Only HTML</p>", text: "  " }),
		});
		const result = await resendAdapter(resendWebhook(EMAIL_ID, NOW), ctx);
		expect(result).toMatchObject({
			kind: "email",
			email: {
				recipients: [],
				from: "",
				subject: "",
				text: "Only HTML",
				receivedAt: NOW.toISOString(),
				attachmentCount: 0,
			},
		});
		http.routes.set(URL, { status: 200, body: "{}" });
		const bare = await resendAdapter(
			resendWebhook(EMAIL_ID, NOW, {
				body: JSON.stringify({
					type: "email.received",
					data: { email_id: EMAIL_ID },
				}),
			}),
			ctx,
		);
		expect(bare).toMatchObject({
			email: { text: "", receivedAt: NOW.toISOString() },
		});
	});

	it("refuses a request without a valid signature", async () => {
		const { ctx } = setup();
		const signed = resendWebhook(EMAIL_ID, NOW);
		const headers = new Headers(signed.headers);
		headers.delete("svix-signature");
		expect(await resendAdapter({ headers, body: signed.body }, ctx)).toEqual({
			kind: "rejected",
			reason: "signature",
		});
		expect(
			await resendAdapter(
				resendWebhook(EMAIL_ID, NOW, {
					secret: "whsec_b3RoZXJzZWNyZXRvdGhlcnNlY3JldA==",
				}),
				ctx,
			),
		).toEqual({ kind: "rejected", reason: "signature" });
		expect(
			await resendAdapter(
				resendWebhook(EMAIL_ID, new Date(NOW.getTime() - 10 * 60 * 1000)),
				ctx,
			),
		).toEqual({ kind: "rejected", reason: "timestamp" });
	});

	it("refuses a body that is not an email event with an email id", async () => {
		const { ctx } = setup();
		expect(
			await resendAdapter(
				resendWebhook(EMAIL_ID, NOW, { body: "not json" }),
				ctx,
			),
		).toEqual({ kind: "rejected", reason: "format" });
		expect(
			await resendAdapter(resendWebhook(EMAIL_ID, NOW, { body: "null" }), ctx),
		).toEqual({ kind: "handled", note: "not_an_email" });
		expect(await resendAdapter(resendWebhook("../x", NOW), ctx)).toEqual({
			kind: "rejected",
			reason: "format",
		});
	});

	it("maps the answers of the Receiving API", async () => {
		const { ctx, http } = setup();
		const send = () => resendAdapter(resendWebhook(EMAIL_ID, NOW), ctx);
		const cases: [() => { status: number; body: string }, unknown][] = [
			[
				() => ({ status: 401, body: "" }),
				{ kind: "retry", reason: "credentials" },
			],
			[
				() => ({ status: 403, body: "" }),
				{ kind: "retry", reason: "credentials" },
			],
			[
				() => ({ status: 404, body: "" }),
				{ kind: "handled", note: "not_an_email" },
			],
			[
				() => ({ status: 502, body: "" }),
				{ kind: "retry", reason: "content_fetch" },
			],
			[
				() => ({ status: 200, body: "<html>" }),
				{ kind: "retry", reason: "content_fetch" },
			],
			[
				() => {
					throw new Error("timeout");
				},
				{ kind: "retry", reason: "content_fetch" },
			],
		];
		for (const [response, expected] of cases) {
			http.routes.set(URL, response);
			expect(await send()).toEqual(expected);
		}
	});
});
