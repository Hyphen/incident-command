/** Thrown when a request body is larger than the limit. */
export class BodyTooLargeError extends Error {
	constructor() {
		super("The request body is larger than the limit");
		this.name = "BodyTooLargeError";
	}
}

/**
 * Reads a request body and stops at `maxBytes`. The `content-length` header
 * can be absent or false, so the read also counts the bytes.
 */
export async function readCapped(
	request: Request,
	maxBytes: number,
): Promise<Buffer> {
	const declared = Number(request.headers.get("content-length"));
	if (declared > maxBytes) {
		throw new BodyTooLargeError();
	}
	const chunks: Uint8Array[] = [];
	let total = 0;
	const reader = request.body?.getReader();
	while (reader) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel().catch(() => {});
			throw new BodyTooLargeError();
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks);
}
