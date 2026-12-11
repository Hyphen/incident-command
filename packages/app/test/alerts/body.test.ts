import { BodyTooLargeError, readCapped } from "@/lib/alerts/body";

function streamed(chunks: string[], headers: Record<string, string> = {}) {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(new TextEncoder().encode(chunk));
			}
			controller.close();
		},
	});
	return new Request("http://localhost/", {
		method: "POST",
		body: stream,
		headers,
		duplex: "half",
	} as RequestInit);
}

describe("readCapped", () => {
	it("reads a body up to the limit", async () => {
		expect((await readCapped(streamed(["ab", "cd"]), 4)).toString()).toBe(
			"abcd",
		);
		expect((await readCapped(new Request("http://localhost/"), 4)).length).toBe(
			0,
		);
	});

	it("stops at a declared or counted size above the limit", async () => {
		await expect(
			readCapped(streamed(["a"], { "content-length": "10" }), 4),
		).rejects.toBeInstanceOf(BodyTooLargeError);
		await expect(readCapped(streamed(["abc", "de"]), 4)).rejects.toThrow(
			"The request body is larger than the limit",
		);
		// A stream that fails to cancel gives the same error.
		const stubborn = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(new Uint8Array(3));
			},
			cancel() {
				throw new Error("cannot cancel");
			},
		});
		const request = new Request("http://localhost/", {
			method: "POST",
			body: stubborn,
			duplex: "half",
		} as RequestInit);
		await expect(readCapped(request, 4)).rejects.toBeInstanceOf(
			BodyTooLargeError,
		);
	});
});
