import { parseMime } from "@/lib/alerts/mime";

function message(lines: string[]): Buffer {
	return Buffer.from(lines.join("\r\n"));
}

describe("parseMime", () => {
	it("reads the addresses, the subject, the text and the attachments", async () => {
		const parsed = await parseMime(
			message([
				"From: Monitor <monitor@example.com>",
				"To: Ops: a@example.com, b@example.com;, c@example.com",
				"Cc: d@example.com",
				"Subject: Disk full",
				"Message-ID: <m1@example.com>",
				"MIME-Version: 1.0",
				'Content-Type: multipart/mixed; boundary="b"',
				"",
				"--b",
				"Content-Type: text/plain",
				"",
				"The disk is full.",
				"--b",
				'Content-Type: text/plain; name="log.txt"',
				'Content-Disposition: attachment; filename="log.txt"',
				"",
				"log",
				"--b--",
			]),
		);
		expect(parsed).toEqual({
			from: "monitor@example.com",
			to: ["a@example.com", "b@example.com", "c@example.com", "d@example.com"],
			subject: "Disk full",
			text: "The disk is full.",
			messageId: "<m1@example.com>",
			attachmentCount: 1,
		});
	});

	it("uses the HTML when there is no text and allows absent headers", async () => {
		const parsed = await parseMime(
			message(["Content-Type: text/html", "", "<p>Only <b>HTML</b></p>"]),
		);
		expect(parsed).toEqual({
			from: "",
			to: [],
			subject: "",
			text: "Only HTML",
			attachmentCount: 0,
		});
		expect((await parseMime(message(["Subject: x", "", ""]))).text).toBe("");
		// A From group without an address gives the name of the group.
		expect((await parseMime(message(["From: Monitors:;", "", "x"]))).from).toBe(
			"Monitors",
		);
	});
});
