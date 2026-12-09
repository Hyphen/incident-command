import { createWebhookSender } from "@/lib/notifications/webhook-request";

describe("createWebhookSender", () => {
	it("keeps a success when the server cannot release the answer", async () => {
		const response = new Response("ok", { status: 200 });
		// A locked stream refuses `cancel`.
		response.body?.getReader();
		const send = createWebhookSender(vi.fn(async () => response));
		await expect(
			send({
				url: "https://hooks.example.com/x",
				body: "{}",
				headers: {},
			}),
		).resolves.toEqual({ ok: true, status: 200 });
	});
});
