import type {
	InboundHttpRequest,
	InboundHttpResponse,
} from "@/lib/alerts/http";
import { type Config, loadConfig } from "@/lib/config";
import { permissionsForRole } from "@/lib/domain/permissions";
import type {
	AgentActor,
	MemberActor,
	Settings,
	Subscriber,
} from "@/lib/domain/types";
import type {
	DeliveryChannel,
	DeliveryChannels,
} from "@/lib/notifications/delivery";
import type { Notifier, NotifyResult } from "@/lib/notifications/notifier";
import type { IncidentNotification } from "@/lib/notifications/templates";
import type {
	WebhookRequest,
	WebhookResponse,
} from "@/lib/notifications/webhook-request";
import { createServices, type Services } from "@/lib/services";
import type { ServiceContext } from "@/lib/services/context";
import { MemoryStore } from "@/lib/store/memory";
import type { DocumentStore } from "@/lib/store/types";

/**
 * Environment that gives the email channel a provider and a sender, so the
 * public subscribe flow works in tests unless a test turns email off.
 */
export const EMAIL_ENV = {
	EMAIL_FROM: "status@test.dev",
	SENDGRID_API_KEY: "SG.test",
};

export class FakeNotifier implements Notifier {
	incidents: {
		notification: IncidentNotification;
		subscribers: Subscriber[];
		channels: DeliveryChannels;
	}[] = [];
	confirmations: { subscriber: Subscriber; channel: DeliveryChannel }[] = [];
	confirmationResult = true;
	fail = false;
	/** Targets that the next send reports as failed. */
	failTargets = new Set<string>();
	private gate: Promise<void> | undefined;

	/** Holds the next send until `release` runs. */
	hold(): () => void {
		let release = () => {};
		this.gate = new Promise((resolve) => {
			release = () => {
				this.gate = undefined;
				resolve();
			};
		});
		return release;
	}

	async notifyIncident(
		notification: IncidentNotification,
		subscribers: Subscriber[],
		channels: DeliveryChannels,
		onResult?: (subscriber: Subscriber, ok: boolean) => Promise<void> | void,
	): Promise<NotifyResult> {
		if (this.fail) {
			throw new Error("notifier exploded");
		}
		if (this.gate) {
			await this.gate;
		}
		this.incidents.push({ notification, subscribers, channels });
		let sent = 0;
		for (const subscriber of subscribers) {
			const ok = !this.failTargets.has(subscriber.target);
			if (ok) {
				sent += 1;
			}
			if (onResult) {
				await onResult(subscriber, ok);
			}
		}
		return { sent, failed: subscribers.length - sent };
	}

	async sendConfirmation(
		subscriber: Subscriber,
		_settings: Settings,
		channel: DeliveryChannel,
	) {
		this.confirmations.push({ subscriber, channel });
		return this.confirmationResult;
	}
}

/** Records event webhook requests. A test sets the next results. */
export class FakeWebhookSender {
	requests: WebhookRequest[] = [];
	/** The result of each request when `results` is empty. */
	result: WebhookResponse = { ok: true, status: 200 };
	/** Results for the next requests, in order. */
	results: WebhookResponse[] = [];
	private gate: Promise<void> | undefined;

	/** Holds the next requests until `release` runs. */
	hold(): () => void {
		let release = () => {};
		this.gate = new Promise((resolve) => {
			release = () => {
				this.gate = undefined;
				resolve();
			};
		});
		return release;
	}

	send = async (request: WebhookRequest): Promise<WebhookResponse> => {
		this.requests.push(request);
		if (this.gate) {
			await this.gate;
		}
		return this.results.shift() ?? this.result;
	};
}

/** Records the requests to the provider hosts and returns programmed responses. */
export class FakeInboundHttp {
	requests: InboundHttpRequest[] = [];
	/** Responses by URL. A function can throw to simulate a network failure. */
	routes = new Map<string, InboundHttpResponse | (() => InboundHttpResponse)>();

	fetch = async (request: InboundHttpRequest): Promise<InboundHttpResponse> => {
		this.requests.push(request);
		const route = this.routes.get(request.url);
		if (route === undefined) {
			return { status: 404, body: "" };
		}
		return typeof route === "function" ? route() : route;
	};
}

export class Clock {
	current: Date;
	constructor(iso = "2026-11-02T12:00:00.000Z") {
		this.current = new Date(iso);
	}
	now = () => new Date(this.current);
	set(iso: string) {
		this.current = new Date(iso);
	}
	advance(ms: number) {
		this.current = new Date(this.current.getTime() + ms);
	}
}

export const ADMIN: MemberActor = {
	type: "member",
	id: "mem_admin",
	name: "Ada Admin",
	role: "admin",
};
export const EDITOR: MemberActor = {
	type: "member",
	id: "mem_editor",
	name: "Ed Editor",
	role: "editor",
};
export const VIEWER: MemberActor = {
	type: "member",
	id: "mem_viewer",
	name: "Vi Viewer",
	role: "viewer",
};

/** An agent actor for service tests. Defaults to the editor permission set. */
export function agentActor(
	permissions: readonly string[] = permissionsForRole("editor"),
	extras: Partial<AgentActor> = {},
): AgentActor {
	return {
		type: "agent",
		id: "agt_test",
		name: "Test agent",
		permissions,
		credential: { type: "token", id: "tok_test" },
		...extras,
	};
}

export interface TestContext extends ServiceContext {
	services: Services;
	clock: Clock;
	notifier: FakeNotifier;
	sender: FakeWebhookSender;
	http: FakeInboundHttp;
	store: DocumentStore;
}

export function createTestContext(
	options: {
		config?: Partial<Config>;
		env?: Record<string, string>;
		store?: DocumentStore;
	} = {},
): TestContext {
	const clock = new Clock();
	const notifier = new FakeNotifier();
	const store = options.store ?? new MemoryStore();
	const config = {
		...loadConfig({ ...EMAIL_ENV, ...options.env }),
		...options.config,
	};
	const sender = new FakeWebhookSender();
	const http = new FakeInboundHttp();
	const ctx: ServiceContext = {
		store,
		notifier,
		webhookSender: sender.send,
		inboundHttp: http.fetch,
		config,
		now: clock.now,
	};
	return {
		...ctx,
		services: createServices(ctx),
		clock,
		notifier,
		sender,
		http,
		store,
	};
}

/** Returns the value, or fails the test when the value is absent. */
export function defined<T>(value: T | null | undefined): T {
	if (value === null || value === undefined) {
		throw new Error("Expected a value");
	}
	return value;
}
