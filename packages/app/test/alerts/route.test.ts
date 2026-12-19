import { POST } from "@/app/api/inbound/email/[integrationId]/[urlKey]/route";
import { createApp, setApp } from "@/lib/app";
import { loadConfig } from "@/lib/config";
import { ADMIN, Clock, EMAIL_ENV, FakeNotifier } from "../helpers";
import { DOMAIN, sendgridForm } from "./support";

afterEach(() => setApp(undefined));

describe("POST /api/inbound/email/{integrationId}/{urlKey}", () => {
	it("passes the request to the ingestion and returns its outcome", async () => {
		const app = await createApp({
			config: loadConfig(EMAIL_ENV),
			notifier: new FakeNotifier(),
			now: new Clock().now,
		});
		setApp(app);
		const { integration, urlKey } = await app.services.alertIntegrations.create(
			ADMIN,
			{
				provider: "sendgrid",
				name: "SendGrid",
				domain: DOMAIN,
			},
		);
		const source = await app.services.alertSources.create(ADMIN, {
			name: "Grafana",
			integrationId: integration.id,
		});
		const { body, headers } = await sendgridForm({
			to: source.address,
			subject: "Disk full",
		});
		const post = (key: string) =>
			POST(
				new Request(
					`https://status.example/api/inbound/email/${integration.id}/${key}`,
					{
						method: "POST",
						headers,
						body: new Uint8Array(body),
					},
				),
				{
					params: Promise.resolve({
						integrationId: integration.id,
						urlKey: key,
					}),
				},
			);
		const response = await post(urlKey);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({ outcome: "fired" });
		const missing = await post("wrong");
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ outcome: "not_found" });
	});
});
