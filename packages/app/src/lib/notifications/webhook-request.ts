import { assertPublicUrl, publicDispatcher } from "./private-network";

/** One webhook request. The caller builds the body and the headers. */
export interface WebhookRequest {
	url: string;
	body: string;
	headers: Record<string, string>;
	/** Allows a request to a private network address. */
	allowPrivateNetworks?: boolean;
	timeoutMs?: number;
}

/** The result of one webhook request. The server does not read the response body. */
export interface WebhookResponse {
	ok: boolean;
	status?: number;
	error?: Error;
}

export type WebhookSender = (
	request: WebhookRequest,
) => Promise<WebhookResponse>;

/**
 * Returns a function that posts one webhook request. It refuses private
 * network addresses unless the request allows them, and it does not follow
 * a redirect. This module does not import airhorn, so the server can send
 * event webhooks without the load of the notification providers.
 */
export function createWebhookSender(doFetch?: typeof fetch): WebhookSender {
	return async (request) => {
		const publicOnly = !request.allowPrivateNetworks;
		try {
			if (publicOnly) {
				assertPublicUrl(request.url);
			}
			const response = await (doFetch ?? fetch)(request.url, {
				method: "POST",
				headers: request.headers,
				body: request.body,
				// A redirect could lead to a private address. A webhook receiver answers itself.
				redirect: "manual",
				signal: AbortSignal.timeout(request.timeoutMs ?? 10_000),
				...(publicOnly ? { dispatcher: publicDispatcher() } : {}),
			});
			// The server does not read the answer. This frees the connection.
			await response.body?.cancel().catch(() => {});
			return response.ok
				? { ok: true, status: response.status }
				: {
						ok: false,
						status: response.status,
						error: new Error(
							`Webhook responded with status ${response.status}`,
						),
					};
		} catch (error) {
			// `fetch` reports "fetch failed" and keeps the reason in `cause`.
			const reason =
				error instanceof Error && error.cause instanceof Error
					? error.cause
					: error;
			return {
				ok: false,
				error: reason instanceof Error ? reason : new Error(String(reason)),
			};
		}
	};
}
