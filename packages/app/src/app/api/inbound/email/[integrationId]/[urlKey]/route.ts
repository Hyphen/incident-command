import { readCapped } from "@/lib/alerts/body";
import { getApp } from "@/lib/app";

export const dynamic = "force-dynamic";

interface Context {
	params: Promise<{ integrationId: string; urlKey: string }>;
}

/**
 * Receives inbound email from SendGrid, Resend or Amazon SES (through SNS).
 * Only the providers call this route. The secret key in the URL and the
 * signature of the provider authorize the request.
 */
export async function POST(
	request: Request,
	context: Context,
): Promise<Response> {
	const { integrationId, urlKey } = await context.params;
	const { services } = await getApp();
	const result = await services.alertIngest.receive(integrationId, urlKey, {
		headers: request.headers,
		read: (maxBytes) => readCapped(request, maxBytes),
	});
	return Response.json(
		{ outcome: result.outcome },
		{ status: result.status, headers: { "cache-control": "no-store" } },
	);
}
