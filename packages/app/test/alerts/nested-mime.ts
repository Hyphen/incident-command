/**
 * A message with `depth` nested multipart parts. The MIME parser refuses a
 * message above its nesting limit.
 */
export function nestedMime(depth: number): string {
	const lines = [
		"From: monitor@example.com",
		"To: tok@alerts.example.com",
		"Subject: Deep",
	];
	for (let i = 0; i < depth; i++) {
		lines.push(
			`Content-Type: multipart/mixed; boundary="b${i}"`,
			"",
			`--b${i}`,
		);
	}
	lines.push("Content-Type: text/plain", "", "Deep text.");
	for (let i = depth - 1; i >= 0; i--) {
		lines.push(`--b${i}--`);
	}
	return lines.join("\r\n");
}
