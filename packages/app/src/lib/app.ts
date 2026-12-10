import { createInboundHttp, type InboundHttp } from "./alerts/http";
import { type Config, loadConfig } from "./config";
import { createNotifier, type Notifier } from "./notifications/notifier";
import type { WebhookSender } from "./notifications/webhook-request";
import { createServices, type Services } from "./services";
import type { CachedStore } from "./store/cached";
import { createStore } from "./store/factory";

export interface App {
	config: Config;
	store: CachedStore;
	notifier: Notifier;
	services: Services;
	/** The clock the services use. Tests move this clock. */
	now: () => Date;
}

export interface CreateAppOptions {
	config?: Config;
	store?: CachedStore;
	notifier?: Notifier;
	webhookSender?: WebhookSender;
	inboundHttp?: InboundHttp;
	now?: () => Date;
}

/**
 * Loads the sender on the first event webhook. The sender loads undici, and
 * that load takes approximately 50 ms and 20 MiB.
 */
const loadWebhookSender: WebhookSender = async (request) => {
	const { createWebhookSender } = await import(
		"./notifications/webhook-request"
	);
	return createWebhookSender()(request);
};

/** Wires configuration, storage, notifications and services together. */
export async function createApp(options: CreateAppOptions = {}): Promise<App> {
	const config = options.config ?? loadConfig();
	const store = options.store ?? (await createStore(config));
	const notifier = options.notifier ?? createNotifier(config);
	await store.connect();
	const now = options.now ?? (() => new Date());
	const services = createServices({
		store,
		notifier,
		webhookSender: options.webhookSender ?? loadWebhookSender,
		inboundHttp: options.inboundHttp ?? createInboundHttp(),
		config,
		now,
	});
	await services.bootstrap();
	return { config, store, notifier, services, now };
}

const globalForApp = globalThis as typeof globalThis & {
	__incidentCommand?: Promise<App>;
};

/**
 * Returns the process-wide app, creating it on first use. If creation fails
 * (for example the database is unreachable) the next call retries.
 */
export function getApp(): Promise<App> {
	globalForApp.__incidentCommand ??= createApp().catch((error: unknown) => {
		globalForApp.__incidentCommand = undefined;
		throw error;
	});
	return globalForApp.__incidentCommand;
}

/** Replaces (or clears) the process-wide app. Useful for tests. */
export function setApp(app: App | Promise<App> | undefined): void {
	globalForApp.__incidentCommand =
		app === undefined ? undefined : Promise.resolve(app);
}
