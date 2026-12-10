/**
 * The only outbound client of the alert feature. It reaches only fixed
 * provider hosts over HTTPS: the Resend API and the regional SNS hosts.
 */
export interface InboundHttpRequest {
	url: string;
	headers?: Record<string, string>;
	timeoutMs: number;
	maxBytes: number;
}

export interface InboundHttpResponse {
	status: number;
	body: string;
}

export type InboundHttp = (
	request: InboundHttpRequest,
) => Promise<InboundHttpResponse>;

export const RESEND_API_HOST = "api.resend.com";
const SNS_HOST = /^sns\.([a-z0-9-]+)\.amazonaws\.com(\.cn)?$/;

/** The region of an SNS host, or undefined when the host is not an SNS host. */
export function snsRegion(host: string): string | undefined {
	return SNS_HOST.exec(host)?.[1];
}

/** True for an HTTPS URL without a port or credentials on an allowed host. */
export function isAllowedInboundUrl(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	return (
		url.protocol === "https:" &&
		url.port === "" &&
		url.username === "" &&
		url.password === "" &&
		(url.hostname === RESEND_API_HOST || snsRegion(url.hostname) !== undefined)
	);
}

/** Thrown when a URL is not on the allowed hosts. */
export class InboundUrlError extends Error {
	constructor() {
		super("The URL is not on an allowed provider host");
		this.name = "InboundUrlError";
	}
}

/** Creates the client. Tests pass a fake `fetch`. */
export function createInboundHttp(doFetch: typeof fetch = fetch): InboundHttp {
	return async (request) => {
		if (!isAllowedInboundUrl(request.url)) {
			throw new InboundUrlError();
		}
		const response = await doFetch(request.url, {
			method: "GET",
			headers: request.headers,
			redirect: "error",
			signal: AbortSignal.timeout(request.timeoutMs),
		});
		const reader = response.body?.getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		while (reader) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			total += value.byteLength;
			if (total > request.maxBytes) {
				await reader.cancel().catch(() => {});
				throw new Error("The response is larger than the limit");
			}
			chunks.push(value);
		}
		return {
			status: response.status,
			body: Buffer.concat(chunks).toString("utf8"),
		};
	};
}
