import { BodyTooLargeError } from "@/lib/alerts/body";
import { RESEND_API_URL } from "@/lib/alerts/resend-inbound";
import {
	MAX_CONCURRENT_INGESTS,
	MAX_EVENTS_PER_MINUTE,
	MAX_SOURCES_PER_EMAIL,
} from "@/lib/services/alert-ingest";
import { signedSnsMessage, snsCertificate } from "../alerts/sns-fixture";
import {
	addSource,
	alertContext,
	DOMAIN,
	ingestInput,
	resendWebhook,
	SIGNING_SECRET,
	sendgridForm,
	sendgridIntegration,
	sendgridKeys,
	TOPIC_ARN,
} from "../alerts/support";
import { ADMIN, createTestContext } from "../helpers";

const EMAIL_ID = "4ef9a417-02e9-4d39-ad75-9611e0fcc33c";

async function setup() {
	const t = alertContext();
	const { integration, urlKey } = await sendgridIntegration(t);
	const source = await addSource(t, integration.id);
	const address = `${source.addressToken}@${DOMAIN}`;
	const receive = async (fields: Record<string, string>) =>
		t.services.alertIngest.receive(
			integration.id,
			urlKey,
			ingestInput(await sendgridForm(fields)),
		);
	return { t, integration, urlKey, source, address, receive };
}

describe("AlertIngestService", () => {
	it("turns a SendGrid email for a source address into an alert", async () => {
		const { t, integration, address, receive } = await setup();
		const result = await receive({
			to: `Alerts <${address}>`,
			from: "monitor@example.com",
			subject: "Disk full",
			text: "The disk is full.",
		});
		expect(result).toEqual({ status: 200, outcome: "fired" });
		const [alert] = (await t.services.alerts.list(ADMIN)).alerts;
		expect(alert).toMatchObject({ title: "Disk full", provider: "sendgrid" });
		expect(
			(await t.services.alertIntegrations.get(ADMIN, integration.id))
				.lastReceivedAt,
		).toBe(t.now().toISOString());
		expect(await receive({ to: `other@${DOMAIN}`, subject: "X" })).toEqual({
			status: 200,
			outcome: "no_source",
		});
	});

	it("refuses an unknown route and accepts nothing for a disabled provider", async () => {
		const { t, integration, receive } = await setup();
		const input = ingestInput(await sendgridForm({}));
		expect(
			await t.services.alertIngest.receive(integration.id, "wrong", input),
		).toEqual({ status: 404, outcome: "not_found" });
		await t.services.alertIntegrations.update(ADMIN, integration.id, {
			enabled: false,
		});
		expect(await receive({})).toEqual({ status: 200, outcome: "disabled" });
	});

	it("sends one email to each source one time and to a maximum count of sources", async () => {
		const { t, integration, source, address, receive } = await setup();
		const others = [];
		for (let i = 0; i < MAX_SOURCES_PER_EMAIL; i++) {
			others.push(await addSource(t, integration.id, { name: `S${i}` }));
		}
		const record = vi.spyOn(t.services.alerts, "record");
		await receive({
			to: [
				address,
				address.toUpperCase(),
				...others.map((s) => `${s.addressToken}@${DOMAIN}`),
			].join(", "),
			subject: "Many",
		});
		const ids = record.mock.calls.map((call) => call[0].id);
		expect(ids).toHaveLength(MAX_SOURCES_PER_EMAIL);
		expect(ids[0]).toBe(source.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("drops the emails of a source above the rate limit for one minute", async () => {
		const { t, source, address, receive } = await setup();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		for (let i = 0; i < MAX_EVENTS_PER_MINUTE; i++) {
			await receive({ to: address, subject: `A${i}`, text: String(i) });
		}
		expect(await receive({ to: address, subject: "Late" })).toEqual({
			status: 200,
			outcome: "dropped",
		});
		expect(
			(await t.services.alertSources.find(source.id))?.throttledReason,
		).toBe("rate");
		t.clock.advance(60 * 1000);
		expect((await receive({ to: address, subject: "Later" })).outcome).toBe(
			"fired",
		);
		warn.mockRestore();
	});

	it("refuses a request that the provider did not sign", async () => {
		const t = alertContext();
		const { integration, urlKey } = await sendgridIntegration(
			t,
			sendgridKeys().publicKey,
		);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const result = await t.services.alertIngest.receive(
			integration.id,
			urlKey,
			ingestInput(await sendgridForm({ subject: "X" })),
		);
		expect(result).toEqual({ status: 403, outcome: "signature" });
		expect(
			(await t.services.alertIntegrations.get(ADMIN, integration.id))
				.lastRejection,
		).toBe("signature");
		expect(warn).toHaveBeenCalledWith(
			`[alerts] ${integration.id} refused: signature`,
		);
		warn.mockRestore();
	});

	it("asks Resend to send again when the content does not load, and accepts other events", async () => {
		const t = alertContext();
		const { integration, urlKey } = await t.services.alertIntegrations.create(
			ADMIN,
			{
				provider: "resend",
				name: "Resend",
				domain: DOMAIN,
				apiKey: "re_test",
				signingSecret: SIGNING_SECRET,
			},
		);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const send = (options = {}) =>
			t.services.alertIngest.receive(
				integration.id,
				urlKey,
				ingestInput(resendWebhook(EMAIL_ID, t.now(), options)),
			);
		t.http.routes.set(`${RESEND_API_URL}${EMAIL_ID}`, {
			status: 500,
			body: "",
		});
		expect(await send()).toEqual({ status: 503, outcome: "content_fetch" });
		expect(await send({ type: "email.sent" })).toEqual({
			status: 200,
			outcome: "not_an_email",
		});
		warn.mockRestore();
	});

	it("asks the provider to send again when the secrets do not decrypt", async () => {
		const t = alertContext();
		const { integration, urlKey } = await t.services.alertIntegrations.create(
			ADMIN,
			{
				provider: "resend",
				name: "Resend",
				domain: DOMAIN,
				apiKey: "re_test",
				signingSecret: SIGNING_SECRET,
			},
		);
		const other = createTestContext({
			env: { ENCRYPTION_KEY: "o".repeat(32) },
			store: t.store,
		});
		const result = await other.services.alertIngest.receive(
			integration.id,
			urlKey,
			ingestInput(resendWebhook(EMAIL_ID, other.now())),
		);
		expect(result).toEqual({ status: 503, outcome: "credentials" });
	});

	it("records the SNS subscription of an SES provider", async () => {
		const t = alertContext();
		const { certificate } = snsCertificate();
		// The certificate is valid from the time that openssl made it.
		t.clock.set(new Date().toISOString());
		const { integration, urlKey } = await t.services.alertIntegrations.create(
			ADMIN,
			{
				provider: "ses",
				name: "SES",
				domain: DOMAIN,
				topicArn: TOPIC_ARN,
			},
		);
		const subscribe =
			"https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription";
		const message = signedSnsMessage(
			{
				Type: "SubscriptionConfirmation",
				SubscribeURL: subscribe,
				Token: "t",
				Message: "x",
			},
			t.now(),
		);
		t.http.routes.set(message.SigningCertURL, {
			status: 200,
			body: certificate,
		});
		t.http.routes.set(subscribe, { status: 200, body: "" });
		const result = await t.services.alertIngest.receive(
			integration.id,
			urlKey,
			{
				headers: new Headers(),
				read: async () => Buffer.from(JSON.stringify(message)),
			},
		);
		expect(result).toEqual({ status: 200, outcome: "subscription_confirmed" });
		expect(
			(await t.services.alertIntegrations.get(ADMIN, integration.id))
				.confirmedAt,
		).toBe(t.now().toISOString());
	});

	it("maps a large body to 413 and a failure to 503", async () => {
		const { t, integration, urlKey } = await setup();
		const tooLarge = await t.services.alertIngest.receive(
			integration.id,
			urlKey,
			{
				headers: new Headers(),
				read: async () => {
					throw new BodyTooLargeError();
				},
			},
		);
		expect(tooLarge).toEqual({ status: 413, outcome: "too_large" });
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const failed = await t.services.alertIngest.receive(
			integration.id,
			urlKey,
			{
				headers: new Headers(),
				read: async () => {
					throw new Error("socket closed");
				},
			},
		);
		expect(failed).toEqual({ status: 503, outcome: "error" });
		expect(warn).toHaveBeenCalledWith(
			`[alerts] ${integration.id} failed: socket closed`,
		);
		vi.spyOn(
			t.services.alertIntegrations,
			"authenticate",
		).mockRejectedValueOnce(new Error("store down"));
		expect(
			await t.services.alertIngest.receive(integration.id, urlKey, {
				headers: new Headers(),
				read: async () => Buffer.alloc(0),
			}),
		).toEqual({ status: 503, outcome: "error" });
		expect(warn).toHaveBeenCalledWith(
			`[alerts] ${integration.id} failed: store down`,
		);
		warn.mockRestore();
	});

	it("refuses a request with the route key when too many requests run at the same time", async () => {
		const { t, integration, urlKey } = await setup();
		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const body = await sendgridForm({ subject: "X" });
		const slow = {
			headers: body.headers,
			read: async () => {
				await gate;
				return body.body;
			},
		};
		const running = Array.from({ length: MAX_CONCURRENT_INGESTS }, () =>
			t.services.alertIngest.receive(integration.id, urlKey, slow),
		);
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(
			await t.services.alertIngest.receive(integration.id, urlKey, slow),
		).toEqual({ status: 503, outcome: "busy" });
		// A request without the route key does not see the limit.
		expect(
			await t.services.alertIngest.receive(integration.id, "wrong", slow),
		).toEqual({ status: 404, outcome: "not_found" });
		release();
		for (const result of await Promise.all(running)) {
			expect(result.status).toBe(200);
		}
		expect(
			(await t.services.alertIngest.receive(integration.id, urlKey, slow))
				.status,
		).toBe(200);
	});
});
