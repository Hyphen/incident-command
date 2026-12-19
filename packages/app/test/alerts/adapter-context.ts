import type { AdapterContext } from "@/lib/alerts/inbound-email";
import { FakeInboundHttp } from "../helpers";
import { DOMAIN } from "./support";

/** An adapter context with a fake HTTP client and a record of confirmations. */
export function adapterContext(
	options: Record<string, string> = {},
	secrets: Record<string, string> = {},
	now = new Date("2026-11-02T12:00:00.000Z"),
) {
	const http = new FakeInboundHttp();
	const confirmed: boolean[] = [];
	const ctx: AdapterContext = {
		integration: {
			id: "ain_test000000000000",
			domain: DOMAIN,
			options,
			secrets,
		},
		now,
		http: http.fetch,
		setConfirmed: async (value) => {
			confirmed.push(value);
		},
	};
	return { ctx, http, confirmed };
}
