import { generateKeyPairSync } from "node:crypto";
import type { CreateAlertSourceInput } from "@/lib/domain/schemas";
import type { AlertSource, InboundEmail } from "@/lib/domain/types";
import { signWebhook } from "@/lib/notifications/standard-webhooks";
import { MemoryStore } from "@/lib/store/memory";
import type {
	CollectionName,
	Doc,
	Query,
	UpdateOptions,
} from "@/lib/store/types";
import { ADMIN, createTestContext, type TestContext } from "../helpers";

export const KEY = "k".repeat(32);
export const DOMAIN = "alerts.example.com";
export const SIGNING_SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
export const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:alerts";

/**
 * A memory store that a test can lock or break. A locked collection refuses
 * each conditional update. A broken operation throws.
 */
export class ControlStore extends MemoryStore {
	locked = new Set<CollectionName>();
	broken = new Set<string>();

	private check(operation: string, collection: CollectionName): void {
		if (this.broken.has(`${operation}:${collection}`)) {
			throw new Error(`${operation} ${collection} failed`);
		}
	}

	override async update<C extends CollectionName>(
		collection: C,
		doc: Doc<C>,
		options?: UpdateOptions,
	): Promise<Doc<C> | undefined> {
		this.check("update", collection);
		if (this.locked.has(collection) && options?.where) {
			return undefined;
		}
		return super.update(collection, doc, options);
	}

	override async insert<C extends CollectionName>(
		collection: C,
		doc: Doc<C>,
	): Promise<Doc<C>> {
		this.check("insert", collection);
		return super.insert(collection, doc);
	}

	override async find<C extends CollectionName>(
		collection: C,
		query?: Query,
	): Promise<Doc<C>[]> {
		this.check("find", collection);
		return super.find(collection, query);
	}
}

export function alertContext(
	options: { key?: boolean; store?: MemoryStore } = {},
): TestContext & { control: ControlStore } {
	const store =
		(options.store as ControlStore | undefined) ?? new ControlStore();
	const t = createTestContext({
		env: options.key === false ? {} : { ENCRYPTION_KEY: KEY },
		store,
	});
	return { ...t, control: store as ControlStore };
}

/** A base64 SPKI DER public key and its private key, as SendGrid gives them. */
export function sendgridKeys() {
	const { publicKey, privateKey } = generateKeyPairSync("ec", {
		namedCurve: "prime256v1",
	});
	return {
		publicKey: publicKey
			.export({ type: "spki", format: "der" })
			.toString("base64"),
		privateKey,
	};
}

export async function sendgridIntegration(t: TestContext, publicKey?: string) {
	return t.services.alertIntegrations.create(ADMIN, {
		provider: "sendgrid",
		name: "SendGrid",
		domain: DOMAIN,
		...(publicKey ? { publicKey } : {}),
	});
}

export async function addSource(
	t: TestContext,
	integrationId: string,
	input: Partial<CreateAlertSourceInput> = {},
): Promise<AlertSource> {
	const source = await t.services.alertSources.create(ADMIN, {
		name: "Grafana",
		integrationId,
		...input,
	});
	return (await t.services.alertSources.find(source.id)) as AlertSource;
}

export function inboundEmail(
	overrides: Partial<InboundEmail> = {},
): InboundEmail {
	return {
		provider: "sendgrid",
		deliveryKey: `m:${Math.random().toString(36).slice(2)}@example.com`,
		recipients: [],
		from: "monitor@example.com",
		subject: "High CPU on db-1",
		text: "CPU is at 95%.",
		receivedAt: "2026-11-02T12:00:00.000Z",
		attachmentCount: 0,
		...overrides,
	};
}

/** A multipart body as SendGrid Inbound Parse sends it. */
export async function sendgridForm(
	fields: Record<string, string>,
	files: Record<string, string> = {},
): Promise<{ body: Buffer; headers: Headers }> {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields)) {
		form.append(name, value);
	}
	for (const [name, value] of Object.entries(files)) {
		form.append(name, new Blob([value], { type: "text/plain" }), `${name}.txt`);
	}
	const request = new Request("http://localhost/", {
		method: "POST",
		body: form,
	});
	return {
		body: Buffer.from(await request.arrayBuffer()),
		headers: new Headers({
			"content-type": request.headers.get("content-type") as string,
		}),
	};
}

/** A Resend `email.received` webhook with a Svix signature. */
export function resendWebhook(
	emailId: string,
	now: Date,
	options: { type?: string; secret?: string; body?: string } = {},
): { body: Buffer; headers: Headers } {
	const body =
		options.body ??
		JSON.stringify({
			type: options.type ?? "email.received",
			created_at: now.toISOString(),
			data: { email_id: emailId },
		});
	const id = "msg_test";
	const timestamp = Math.floor(now.getTime() / 1000);
	return {
		body: Buffer.from(body),
		headers: new Headers({
			"svix-id": id,
			"svix-timestamp": String(timestamp),
			"svix-signature": signWebhook(
				options.secret ?? SIGNING_SECRET,
				id,
				timestamp,
				body,
			),
		}),
	};
}

/** The input of `AlertIngestService.receive` for a body. */
export function ingestInput(request: { body: Buffer; headers: Headers }) {
	return {
		headers: request.headers,
		read: async () => request.body,
	};
}
