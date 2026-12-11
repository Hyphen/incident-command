import {
	type AirhornProvider,
	type AirhornProviderMessage,
	type AirhornProviderSendResult,
	AirhornSendType,
} from "airhorn";
import { hmacSha256 } from "../crypto";
import { createWebhookSender } from "./webhook-request";

export const SIGNATURE_HEADER = "x-incident-command-signature";

export interface WebhookProviderOptions {
	/** When set, requests carry an HMAC-SHA256 signature of the body. */
	secret?: string;
	timeoutMs?: number;
	/**
	 * Allows requests to private network addresses. An admin sets it on the
	 * webhook channel. Off by default, so a webhook URL cannot reach a host
	 * inside the network of the server.
	 */
	allowPrivateNetworks?: boolean;
	fetch?: typeof fetch;
}

/**
 * Airhorn webhook provider that posts the rendered template content as the raw
 * JSON body (Slack, Discord and generic receivers all understand the payload)
 * and optionally signs it so receivers can verify the sender.
 */
export class WebhookProvider implements AirhornProvider {
	readonly name = "incident-command-webhook";
	readonly capabilities = [AirhornSendType.Webhook];
	private readonly options: WebhookProviderOptions;

	constructor(options: WebhookProviderOptions = {}) {
		this.options = options;
	}

	async send(
		message: AirhornProviderMessage,
	): Promise<AirhornProviderSendResult> {
		const body = message.content;
		const headers: Record<string, string> = {
			"content-type": "application/json",
			"user-agent": "incident-command",
		};
		if (this.options.secret) {
			headers[SIGNATURE_HEADER] =
				`sha256=${hmacSha256(this.options.secret, body)}`;
		}
		const result = await createWebhookSender(this.options.fetch)({
			url: message.to,
			body,
			headers,
			allowPrivateNetworks: this.options.allowPrivateNetworks,
			timeoutMs: this.options.timeoutMs,
		});
		if (result.ok) {
			return { success: true, response: { status: result.status }, errors: [] };
		}
		const error = result.error as Error;
		return {
			success: false,
			response:
				result.status === undefined
					? { error: error.message }
					: { status: result.status },
			errors: [error],
		};
	}
}
