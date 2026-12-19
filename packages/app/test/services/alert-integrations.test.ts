import { generateKeyPairSync } from "node:crypto";
import { sha256 } from "@/lib/crypto";
import {
	ConflictError,
	NotFoundError,
	PermissionDeniedError,
	ValidationError,
} from "@/lib/errors";
import { EncryptionKeyMissingError } from "@/lib/secrets";
import {
	ALERT_INTEGRATION_CHANGED,
	ALERT_INTEGRATION_IN_USE,
	ALERT_INTEGRATION_LIMIT_REACHED,
	ALERT_PUBLIC_KEY_INVALID,
	MAX_ALERT_INTEGRATIONS,
} from "@/lib/services/alert-integrations";
import {
	addSource,
	alertContext,
	DOMAIN,
	SIGNING_SECRET,
	sendgridIntegration,
	sendgridKeys,
	TOPIC_ARN,
} from "../alerts/support";
import { ADMIN, agentActor, createTestContext, EDITOR } from "../helpers";

const MINUTE = 60 * 1000;

function resend(t: ReturnType<typeof alertContext>) {
	return t.services.alertIntegrations.create(ADMIN, {
		provider: "resend",
		name: "Resend",
		domain: "abc.resend.app",
		apiKey: "re_test_key",
		signingSecret: SIGNING_SECRET,
	});
}

describe("AlertIntegrationService", () => {
	it("keeps only a hash of the route key and accepts the key one time per request", async () => {
		const t = alertContext();
		const { integration, urlKey } = await sendgridIntegration(t);
		expect(integration).toMatchObject({
			provider: "sendgrid",
			domain: DOMAIN,
			enabled: true,
			savedSecrets: [],
			credentialsReadable: true,
		});
		expect(integration).not.toHaveProperty("urlKeyHash");
		const stored = await t.store.get("alert_integrations", integration.id);
		expect(stored?.urlKeyHash).toBe(sha256(urlKey));
		expect(JSON.stringify(stored)).not.toContain(urlKey);
		const auth = t.services.alertIntegrations;
		expect((await auth.authenticate(integration.id, urlKey))?.id).toBe(
			integration.id,
		);
		expect(
			await auth.authenticate(integration.id, `${urlKey}x`),
		).toBeUndefined();
		expect(
			await auth.authenticate("ain_missing0000000", urlKey),
		).toBeUndefined();
		expect(await auth.authenticate("../etc", urlKey)).toBeUndefined();
	});

	it("lets an admin change providers and lets an agent only read them", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(t);
		await expect(
			t.services.alertIntegrations.list(EDITOR),
		).rejects.toBeInstanceOf(PermissionDeniedError);
		const reader = agentActor(["alerts.sources.read"]);
		expect(await t.services.alertIntegrations.list(reader)).toHaveLength(1);
		expect(
			(await t.services.alertIntegrations.get(reader, integration.id)).id,
		).toBe(integration.id);
		await expect(
			t.services.alertIntegrations.create(reader, {
				provider: "ses",
				name: "SES",
				domain: DOMAIN,
				topicArn: TOPIC_ARN,
			}),
		).rejects.toBeInstanceOf(PermissionDeniedError);
	});

	it("refuses more than the maximum count", async () => {
		const t = alertContext();
		for (let i = 0; i < MAX_ALERT_INTEGRATIONS; i++) {
			await sendgridIntegration(t);
		}
		await expect(sendgridIntegration(t)).rejects.toThrow(
			ALERT_INTEGRATION_LIMIT_REACHED,
		);
	});

	it("encrypts the Resend secrets and needs ENCRYPTION_KEY for them", async () => {
		const t = alertContext();
		const { integration } = await resend(t);
		expect(integration.savedSecrets).toEqual(["apiKey", "signingSecret"]);
		const stored = await t.store.get("alert_integrations", integration.id);
		expect(JSON.stringify(stored)).not.toContain("re_test_key");
		expect(t.services.alertIntegrations.decrypt(stored as never)).toEqual({
			apiKey: "re_test_key",
			signingSecret: SIGNING_SECRET,
		});
		expect(t.services.alertIntegrations.canStoreSecrets).toBe(true);

		const plain = alertContext({ key: false });
		expect(plain.services.alertIntegrations.canStoreSecrets).toBe(false);
		await expect(resend(plain)).rejects.toBeInstanceOf(
			EncryptionKeyMissingError,
		);
		const ses = await plain.services.alertIntegrations.create(ADMIN, {
			provider: "ses",
			name: "SES",
			domain: DOMAIN,
			topicArn: TOPIC_ARN,
		});
		expect(ses.integration.options).toEqual({ topicArn: TOPIC_ARN });
	});

	it("shows when a saved secret does not decrypt with the current key", async () => {
		const t = alertContext();
		const { integration } = await resend(t);
		const other = createTestContext({
			env: { ENCRYPTION_KEY: "o".repeat(32) },
			store: t.store,
		});
		const view = await other.services.alertIntegrations.get(
			ADMIN,
			integration.id,
		);
		expect(view.credentialsReadable).toBe(false);
	});

	it("accepts only an elliptic curve public key for SendGrid", async () => {
		const t = alertContext();
		const { publicKey } = sendgridKeys();
		const saved = await sendgridIntegration(t, publicKey);
		expect(saved.integration.options.publicKey).toBe(publicKey);
		const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 })
			.publicKey.export({ type: "spki", format: "der" })
			.toString("base64");
		await expect(sendgridIntegration(t, rsa)).rejects.toThrow(
			ALERT_PUBLIC_KEY_INVALID,
		);
		await expect(sendgridIntegration(t, "AAAA")).rejects.toThrow(
			ALERT_PUBLIC_KEY_INVALID,
		);
		await expect(
			t.services.alertIntegrations.update(ADMIN, saved.integration.id, {
				publicKey: "AAAA",
			}),
		).rejects.toBeInstanceOf(ValidationError);
	});

	it("changes the fields of the provider and refuses fields of a different provider", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(
			t,
			sendgridKeys().publicKey,
		);
		const service = t.services.alertIntegrations;
		const changed = await service.update(ADMIN, integration.id, {
			revision: integration.revision,
			name: "Main",
			domain: "Mail.Example.com",
			enabled: false,
			publicKey: "",
		});
		expect(changed).toMatchObject({
			name: "Main",
			domain: "mail.example.com",
			enabled: false,
			options: {},
			revision: 2,
		});
		await expect(
			service.update(ADMIN, integration.id, { revision: 1, name: "Old" }),
		).rejects.toThrow(ALERT_INTEGRATION_CHANGED);
		await expect(
			service.update(ADMIN, integration.id, { topicArn: TOPIC_ARN }),
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			service.update(ADMIN, integration.id, { apiKey: "re_x" }),
		).rejects.toBeInstanceOf(ValidationError);
		const key = sendgridKeys().publicKey;
		expect(
			(await service.update(ADMIN, integration.id, { publicKey: key })).options,
		).toEqual({ publicKey: key });

		const { integration: resendRow } = await resend(t);
		await expect(
			service.update(ADMIN, resendRow.id, { publicKey: key }),
		).rejects.toBeInstanceOf(ValidationError);
		await service.update(ADMIN, resendRow.id, {
			apiKey: "re_new",
			signingSecret: "",
		});
		const stored = await t.store.get("alert_integrations", resendRow.id);
		expect(service.decrypt(stored as never)).toEqual({
			apiKey: "re_new",
			signingSecret: SIGNING_SECRET,
		});
	});

	it("forgets the SNS confirmation when the topic changes", async () => {
		const t = alertContext();
		const { integration } = await t.services.alertIntegrations.create(ADMIN, {
			provider: "ses",
			name: "SES",
			domain: DOMAIN,
			topicArn: TOPIC_ARN,
		});
		const service = t.services.alertIntegrations;
		await service.setConfirmed(integration.id, true);
		expect((await service.get(ADMIN, integration.id)).confirmedAt).toBe(
			t.now().toISOString(),
		);
		await service.update(ADMIN, integration.id, { topicArn: TOPIC_ARN });
		expect(
			(await service.get(ADMIN, integration.id)).confirmedAt,
		).toBeDefined();
		await service.update(ADMIN, integration.id, {
			topicArn: `${TOPIC_ARN}-two`,
		});
		expect(
			(await service.get(ADMIN, integration.id)).confirmedAt,
		).toBeUndefined();
		await service.setConfirmed(integration.id, true);
		await service.setConfirmed(integration.id, false);
		expect(
			(await service.get(ADMIN, integration.id)).confirmedAt,
		).toBeUndefined();
	});

	it("replaces the route key", async () => {
		const t = alertContext();
		const { integration, urlKey } = await sendgridIntegration(t);
		const next = await t.services.alertIntegrations.regenerateUrlKey(
			ADMIN,
			integration.id,
		);
		expect(next.urlKey).not.toBe(urlKey);
		expect(
			await t.services.alertIntegrations.authenticate(integration.id, urlKey),
		).toBeUndefined();
		expect(
			await t.services.alertIntegrations.authenticate(
				integration.id,
				next.urlKey,
			),
		).toBeDefined();
	});

	it("removes a provider only when no source uses it", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(t);
		const source = await addSource(t, integration.id);
		await expect(
			t.services.alertIntegrations.remove(ADMIN, integration.id),
		).rejects.toThrow(ALERT_INTEGRATION_IN_USE);
		await t.services.alertSources.remove(ADMIN, source.id);
		await t.services.alertIntegrations.remove(ADMIN, integration.id);
		await expect(
			t.services.alertIntegrations.get(ADMIN, integration.id),
		).rejects.toBeInstanceOf(NotFoundError);
	});

	it("records the last received and refused request once a minute at most", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(t);
		const service = t.services.alertIntegrations;
		await service.noteReceived(integration.id);
		await service.noteRejected(integration.id, "signature");
		const first = await service.get(ADMIN, integration.id);
		expect(first).toMatchObject({
			lastReceivedAt: t.now().toISOString(),
			lastRejection: "signature",
		});
		t.clock.advance(1000);
		await service.noteRejected(integration.id, "signature");
		expect((await service.get(ADMIN, integration.id)).lastRejectedAt).toBe(
			first.lastRejectedAt,
		);
		t.clock.advance(MINUTE);
		await service.noteRejected(integration.id, "signature");
		expect((await service.get(ADMIN, integration.id)).lastRejectedAt).not.toBe(
			first.lastRejectedAt,
		);
	});

	it("logs a failed status write and fails a change that never gets a write", async () => {
		const t = alertContext();
		const { integration } = await sendgridIntegration(t);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		t.control.broken.add("update:alert_integrations");
		await t.services.alertIntegrations.noteReceived(integration.id);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining(
				`failed to record the state of ${integration.id}`,
			),
		);
		error.mockRestore();
		t.control.broken.clear();
		t.control.locked.add("alert_integrations");
		await expect(
			t.services.alertIntegrations.update(ADMIN, integration.id, { name: "X" }),
		).rejects.toBeInstanceOf(ConflictError);
	});
});
