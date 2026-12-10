import {
	createInboundHttp,
	InboundUrlError,
	isAllowedInboundUrl,
	snsRegion,
} from "@/lib/alerts/http";

describe("inbound HTTP client", () => {
	it("allows only HTTPS URLs on the Resend and SNS hosts", () => {
		expect(
			isAllowedInboundUrl("https://api.resend.com/emails/receiving/x"),
		).toBe(true);
		expect(
			isAllowedInboundUrl("https://sns.eu-west-1.amazonaws.com/a.pem"),
		).toBe(true);
		expect(
			isAllowedInboundUrl("https://sns.cn-north-1.amazonaws.com.cn/a.pem"),
		).toBe(true);
		for (const url of [
			"http://api.resend.com/",
			"https://api.resend.com:8443/",
			"https://user:pw@api.resend.com/",
			"https://user@api.resend.com/",
			"https://sns.us-east-1.amazonaws.com.evil.com/",
			"https://example.com/",
			"not a url",
		]) {
			expect(isAllowedInboundUrl(url)).toBe(false);
		}
		expect(snsRegion("sns.us-east-1.amazonaws.com")).toBe("us-east-1");
		expect(snsRegion("s3.amazonaws.com")).toBeUndefined();
	});

	it("sends a GET without redirects and returns the text", async () => {
		const doFetch = vi.fn(async () => new Response("hello", { status: 201 }));
		const http = createInboundHttp(doFetch as unknown as typeof fetch);
		expect(
			await http({
				url: "https://api.resend.com/x",
				headers: { accept: "application/json" },
				timeoutMs: 1000,
				maxBytes: 10,
			}),
		).toEqual({ status: 201, body: "hello" });
		expect(doFetch).toHaveBeenCalledWith(
			"https://api.resend.com/x",
			expect.objectContaining({ method: "GET", redirect: "error" }),
		);
		const empty = createInboundHttp(
			(async () =>
				new Response(null, { status: 204 })) as unknown as typeof fetch,
		);
		expect(
			await empty({
				url: "https://api.resend.com/x",
				timeoutMs: 1000,
				maxBytes: 10,
			}),
		).toEqual({ status: 204, body: "" });
	});

	it("refuses a different host and a large response", async () => {
		const doFetch = vi.fn(async () => new Response("x".repeat(20)));
		const http = createInboundHttp(doFetch as unknown as typeof fetch);
		await expect(
			http({ url: "https://example.com/", timeoutMs: 1000, maxBytes: 10 }),
		).rejects.toBeInstanceOf(InboundUrlError);
		expect(doFetch).not.toHaveBeenCalled();
		await expect(
			http({ url: "https://api.resend.com/x", timeoutMs: 1000, maxBytes: 10 }),
		).rejects.toThrow("The response is larger than the limit");
		const stubborn = createInboundHttp(
			(async () =>
				new Response(
					new ReadableStream<Uint8Array>({
						pull(controller) {
							controller.enqueue(new Uint8Array(8));
						},
						cancel() {
							throw new Error("cannot cancel");
						},
					}),
				)) as unknown as typeof fetch,
		);
		await expect(
			stubborn({
				url: "https://api.resend.com/x",
				timeoutMs: 1000,
				maxBytes: 10,
			}),
		).rejects.toThrow("The response is larger than the limit");
	});

	it("uses the global fetch by default", () => {
		expect(typeof createInboundHttp()).toBe("function");
	});
});
