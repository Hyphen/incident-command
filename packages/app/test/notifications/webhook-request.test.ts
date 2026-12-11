import { createWebhookSender } from "@/lib/notifications/webhook-request";

describe("createWebhookSender", () => {
	it("keeps a success when the connection breaks after the answer", async () => {
		// The receiver answered 200, then the connection broke. Thus the body
		// stream has an error, and its cancel rejects. A retry would send a
		// duplicate.
		const body = new ReadableStream({
			start(controller) {
				controller.error(new Error("socket hang up"));
			},
		});
		const send = createWebhookSender(
			vi.fn(async () => new Response(body, { status: 200 })),
		);
		await expect(
			send({
				url: "https://hooks.example.com/x",
				body: "{}",
				headers: {},
			}),
		).resolves.toEqual({ ok: true, status: 200 });
	});
});
