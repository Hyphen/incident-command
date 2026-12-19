import {
	cleanMessageId,
	headerValue,
	htmlToText,
	MAX_RECIPIENTS,
	parseAddresses,
} from "@/lib/alerts/inbound-email";

describe("inbound email helpers", () => {
	it("finds each address once, in lower case, up to the limit", () => {
		expect(
			parseAddresses([
				'"Ops, Team" <Ops@Example.com>, b@example.com',
				null,
				undefined,
				"ops@example.com; not-an-address",
			]),
		).toEqual(["ops@example.com", "b@example.com"]);
		const many = Array.from(
			{ length: MAX_RECIPIENTS + 5 },
			(_, i) => `u${i}@x.io`,
		);
		expect(parseAddresses([many.join(",")])).toHaveLength(MAX_RECIPIENTS);
	});

	it("makes plain text from HTML without script or style content", () => {
		expect(
			htmlToText(
				"<style>p{}</style><h1>Alert</h1><p>CPU &gt; 90% &amp; rising&nbsp;now</p>" +
					"<SCRIPT>alert(1)</SCRIPT><div>Host:\t db-1</div>&#65;&#x42;&#0;&bogus;<br/>end",
			),
		).toBe("Alert\n\nCPU > 90% & rising now\n\nHost: db-1\nAB&bogus;\nend");
		expect(htmlToText("<p>one</p><p></p><p></p><p>two")).toBe("one\n\ntwo");
		expect(htmlToText("text <b")).toBe("text");
		expect(htmlToText("<script>never closed")).toBe("");
		expect(htmlToText("<>x</>")).toBe("x");
	});

	it("removes the angle brackets of a Message-ID", () => {
		expect(cleanMessageId(" <abc@example.com> ")).toBe("abc@example.com");
		expect(cleanMessageId("<>")).toBeUndefined();
		expect(cleanMessageId(null)).toBeUndefined();
		expect(cleanMessageId("x".repeat(600))).toHaveLength(500);
	});

	it("reads one header and joins its folded lines", () => {
		const raw =
			"Subject: Hi\r\nMessage-ID:\r\n <abc@\r\n\texample.com>\r\nTo: a@b.c";
		expect(headerValue(raw, "Message-ID")).toBe("<abc@ example.com>");
		expect(headerValue(raw, "to")).toBe("a@b.c");
		expect(headerValue(raw, "cc")).toBeUndefined();
	});
});
