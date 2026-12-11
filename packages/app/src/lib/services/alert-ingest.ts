import type { AdapterResult, InboundAdapter } from "../alerts/inbound-email";
import type {
	AlertIntegration,
	AlertSource,
	InboundProvider,
} from "../domain/types";
import { errorMessage } from "../errors";
import type { AlertIntegrationService } from "./alert-integrations";
import type { AlertSourceService } from "./alert-sources";
import type { AlertService } from "./alerts";
import type { ServiceContext } from "./context";

/** The largest request body of each provider. */
export const MAX_BODY_BYTES: Record<InboundProvider, number> = {
	sendgrid: 10 * 1024 * 1024,
	resend: 256 * 1024,
	ses: 1024 * 1024,
};
/** Requests that this process handles at the same time. */
export const MAX_CONCURRENT_INGESTS = 4;
/** Emails for one source in one minute, in this process. */
export const MAX_EVENTS_PER_MINUTE = 60;
/** The most sources that one email can reach. */
export const MAX_SOURCES_PER_EMAIL = 5;

const MINUTE = 60 * 1000;

export interface IngestInput {
	headers: Headers;
	/** Reads the body. Throws a `BodyTooLargeError` above `maxBytes`. */
	read(maxBytes: number): Promise<Buffer>;
}

export interface IngestResult {
	status: 200 | 403 | 404 | 413 | 503;
	outcome: string;
}

/**
 * Loads an adapter on the first request of its provider, so the code of a
 * provider that nobody uses does not load.
 */
async function loadAdapter(provider: InboundProvider): Promise<InboundAdapter> {
	switch (provider) {
		case "sendgrid":
			return (await import("../alerts/sendgrid-parse")).sendgridAdapter;
		case "resend":
			return (await import("../alerts/resend-inbound")).resendAdapter;
		case "ses":
			return (await import("../alerts/ses-sns")).sesAdapter;
	}
}

function log(message: string): void {
	console.warn(`[alerts] ${message}`);
}

/**
 * The entry of the inbound email route. The route key and the signature of
 * the provider are the authorization, so this service has no actor. It never
 * throws: each result maps to a status code that tells the provider to stop
 * or to send again.
 */
export class AlertIngestService {
	private readonly ctx: ServiceContext;
	private readonly integrations: AlertIntegrationService;
	private readonly sources: AlertSourceService;
	private readonly alerts: AlertService;
	private active = 0;
	private readonly windows = new Map<
		string,
		{ start: number; count: number }
	>();

	constructor(
		ctx: ServiceContext,
		integrations: AlertIntegrationService,
		sources: AlertSourceService,
		alerts: AlertService,
	) {
		this.ctx = ctx;
		this.integrations = integrations;
		this.sources = sources;
		this.alerts = alerts;
	}

	async receive(
		integrationId: string,
		urlKey: string,
		input: IngestInput,
	): Promise<IngestResult> {
		let integration: AlertIntegration | undefined;
		try {
			integration = await this.integrations.authenticate(integrationId, urlKey);
		} catch (error) {
			log(`${integrationId} failed: ${errorMessage(error)}`);
			return { status: 503, outcome: "error" };
		}
		if (!integration) {
			return { status: 404, outcome: "not_found" };
		}
		// Only requests with the route key count against the limit.
		if (this.active >= MAX_CONCURRENT_INGESTS) {
			return { status: 503, outcome: "busy" };
		}
		this.active++;
		try {
			return await this.handle(integration, input);
		} catch (error) {
			const name = (error as Error).name;
			if (name === "BodyTooLargeError") {
				await this.integrations.noteRejected(integrationId, "too_large");
				return { status: 413, outcome: "too_large" };
			}
			log(`${integrationId} failed: ${errorMessage(error)}`);
			return { status: 503, outcome: "error" };
		} finally {
			this.active--;
		}
	}

	private async handle(
		integration: AlertIntegration,
		input: IngestInput,
	): Promise<IngestResult> {
		if (!integration.enabled) {
			return { status: 200, outcome: "disabled" };
		}
		const body = await input.read(MAX_BODY_BYTES[integration.provider]);
		let secrets: Record<string, string>;
		try {
			secrets = this.integrations.decrypt(integration);
		} catch {
			await this.integrations.noteRejected(integration.id, "credentials");
			return { status: 503, outcome: "credentials" };
		}
		const adapter = await loadAdapter(integration.provider);
		const result: AdapterResult = await adapter(
			{ headers: input.headers, body },
			{
				integration: {
					id: integration.id,
					domain: integration.domain,
					options: integration.options,
					secrets,
				},
				now: this.ctx.now(),
				http: this.ctx.inboundHttp,
				setConfirmed: (confirmed) =>
					this.integrations.setConfirmed(integration.id, confirmed),
			},
		);
		switch (result.kind) {
			case "rejected":
			case "retry":
				log(`${integration.id} refused: ${result.reason}`);
				await this.integrations.noteRejected(integration.id, result.reason);
				return result.kind === "rejected"
					? { status: 403, outcome: result.reason }
					: { status: 503, outcome: result.reason };
			case "handled":
				await this.integrations.noteReceived(integration.id);
				return { status: 200, outcome: result.note };
		}
		await this.integrations.noteReceived(integration.id);
		const sources: AlertSource[] = [];
		for (const recipient of result.email.recipients) {
			const source = await this.sources.findByAddress(integration, recipient);
			if (source && !sources.some((known) => known.id === source.id)) {
				sources.push(source);
			}
			if (sources.length >= MAX_SOURCES_PER_EMAIL) {
				break;
			}
		}
		if (sources.length === 0) {
			return { status: 200, outcome: "no_source" };
		}
		let outcome = "dropped";
		for (const source of sources) {
			if (!this.allow(source.id)) {
				await this.sources.noteThrottled(source.id, "rate");
				continue;
			}
			outcome = (await this.alerts.record(source, result.email)).outcome;
		}
		return { status: 200, outcome };
	}

	/** A fixed window counter for each source, in this process. */
	private allow(sourceId: string): boolean {
		const now = this.ctx.now().getTime();
		const window = this.windows.get(sourceId);
		if (!window || now - window.start >= MINUTE) {
			this.windows.set(sourceId, { start: now, count: 1 });
			return true;
		}
		window.count++;
		return window.count <= MAX_EVENTS_PER_MINUTE;
	}
}
