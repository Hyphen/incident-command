import { createSign } from "node:crypto";
import {
	SENDGRID_MAX_AGE_MS,
	SENDGRID_SIGNATURE_HEADER,
	SENDGRID_TIMESTAMP_HEADER,
	sendgridAdapter,
} from "@/lib/alerts/sendgrid-parse";
import { adapterContext } from "./adapter-context";
import { nestedMime } from "./nested-mime";
import { sendgridForm, sendgridKeys } from "./support";

const NOW = new Date("2026-11-02T12:00:00.000Z");

function sign(
	privateKey: ReturnType<typeof sendgridKeys>["privateKey"],
	timestamp: string,
	body: Buffer,
) {
	return createSign("sha256")
		.update(timestamp)
		.update(body)
		.sign({ key: privateKey, dsaEncoding: "der" }, "base64");
}

describe("sendgridAdapter", () => {
	it("reads the parsed fields of an email", async () => {
		const request = await sendgridForm(
			{
				to: "Alerts <tok@alerts.example.com>",
				cc: "copy@alerts.example.com",
				from: "Monitor <monitor@example.com>",
				subject: "Disk full",
				text: "The disk is full.",
				headers: "Message-ID: <m1@example.com>\nSubject: Disk full",
				envelope: JSON.stringify({ to: ["env@alerts.example.com", 7] }),
			},
			{ attachment1: "log" },
		);
		const { ctx } = adapterContext();
		expect(await sendgridAdapter(request, ctx)).toEqual({
			kind: "email",
			email: {
				provider: "sendgrid",
				deliveryKey: "m:m1@example.com",
				messageId: "m1@example.com",
				recipients: [
					"env@alerts.example.com",
					"tok@alerts.example.com",
					"copy@alerts.example.com",
				],
				from: "Monitor <monitor@example.com>",
				subject: "Disk full",
				text: "The disk is full.",
				receivedAt: NOW.toISOString(),
				attachmentCount: 1,
			},
		});
	});

	it("uses the HTML and a content hash when the text and the Message-ID are absent", async () => {
		const { ctx } = adapterContext();
		const first = await sendgridAdapter(
			await sendgridForm({ html: "<p>Hi</p>", envelope: "{bad" }),
			ctx,
		);
		const second = await sendgridAdapter(
			await sendgridForm({ html: "<p>Hi</p>", envelope: "{}" }),
			ctx,
		);
		expect(first).toMatchObject({ kind: "email", email: { text: "Hi" } });
		if (first.kind !== "email" || second.kind !== "email") throw new Error();
		expect(first.email.deliveryKey).toMatch(/^h:[0-9a-f]{64}$/);
		expect(second.email.deliveryKey).toBe(first.email.deliveryKey);
		expect(first.email.messageId).toBeUndefined();
	});

	it("parses the full message in raw mode", async () => {
		const raw = [
			"From: monitor@example.com",
			"To: tok@alerts.example.com",
			"Subject: Raw alert",
			"Message-ID: <raw@example.com>",
			"",
			"Raw text.",
		].join("\r\n");
		const { ctx } = adapterContext();
		const result = await sendgridAdapter(
			await sendgridForm({ email: raw }),
			ctx,
		);
		expect(result).toMatchObject({
			kind: "email",
			email: {
				deliveryKey: "m:raw@example.com",
				recipients: ["tok@alerts.example.com"],
				from: "monitor@example.com",
				subject: "Raw alert",
				text: "Raw text.\n",
			},
		});
	});

	it("refuses a body that is not a form or a message that does not parse", async () => {
		const { ctx } = adapterContext();
		expect(
			await sendgridAdapter(
				{ headers: new Headers(), body: Buffer.from("x") },
				ctx,
			),
		).toEqual({ kind: "rejected", reason: "format" });
		// A raw message that the MIME parser refuses is not sent again.
		expect(
			await sendgridAdapter(await sendgridForm({ email: nestedMime(40) }), ctx),
		).toEqual({ kind: "rejected", reason: "format" });
	});

	it("checks the signature when the provider has a public key", async () => {
		const { publicKey, privateKey } = sendgridKeys();
		const { ctx } = adapterContext({ publicKey }, {}, NOW);
		const request = await sendgridForm({ subject: "Signed", text: "x" });
		const timestamp = String(NOW.getTime() / 1000);
		const signed = (
			stamp: string,
			signature = sign(privateKey, stamp, request.body),
		) => {
			const headers = new Headers(request.headers);
			headers.set(SENDGRID_TIMESTAMP_HEADER, stamp);
			headers.set(SENDGRID_SIGNATURE_HEADER, signature);
			return { headers, body: request.body };
		};
		expect((await sendgridAdapter(signed(timestamp), ctx)).kind).toBe("email");
		expect(await sendgridAdapter(request, ctx)).toEqual({
			kind: "rejected",
			reason: "signature",
		});
		const other = sendgridKeys().privateKey;
		expect(
			await sendgridAdapter(
				signed(timestamp, sign(other, timestamp, request.body)),
				ctx,
			),
		).toEqual({ kind: "rejected", reason: "signature" });
		const old = String((NOW.getTime() - SENDGRID_MAX_AGE_MS - 1000) / 1000);
		const future = String((NOW.getTime() + 10 * 60 * 1000) / 1000);
		for (const stamp of [old, future, "soon"]) {
			expect(await sendgridAdapter(signed(stamp), ctx)).toEqual({
				kind: "rejected",
				reason: "timestamp",
			});
		}
	});
});
