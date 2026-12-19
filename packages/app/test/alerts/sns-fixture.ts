import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type SnsMessage, stringToSign } from "@/lib/alerts/sns-signature";
import { TOPIC_ARN } from "./support";

let pair: { certificate: string; privateKey: string } | undefined;
let certIndex = 0;

/** A self-signed certificate that is valid from now for two days, and its key. */
export function snsCertificate(): { certificate: string; privateKey: string } {
	if (pair) {
		return pair;
	}
	const dir = mkdtempSync(join(tmpdir(), "sns-"));
	try {
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-keyout",
				join(dir, "key.pem"),
				"-out",
				join(dir, "cert.pem"),
				"-days",
				"2",
				"-subj",
				"/CN=sns.amazonaws.com",
			],
			{ stdio: "ignore" },
		);
		pair = {
			certificate: readFileSync(join(dir, "cert.pem"), "utf8"),
			privateKey: readFileSync(join(dir, "key.pem"), "utf8"),
		};
		return pair;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** A new certificate URL for each message, so the cache of one test does not change a different test. */
function certUrl(): string {
	certIndex++;
	return `https://sns.us-east-1.amazonaws.com/SimpleNotificationService-${certIndex}.pem`;
}

/** An SNS message that the test certificate signs. */
export function signedSnsMessage(
	fields: Partial<SnsMessage> & Pick<SnsMessage, "Type">,
	now: Date,
	version: "1" | "2" = "2",
): SnsMessage {
	const message = {
		MessageId: "sns-1",
		TopicArn: TOPIC_ARN,
		Message: "",
		Timestamp: now.toISOString(),
		SignatureVersion: version,
		Signature: "",
		SigningCertURL: certUrl(),
		...fields,
	} as SnsMessage;
	message.Signature = createSign(version === "1" ? "RSA-SHA1" : "RSA-SHA256")
		.update(stringToSign(message))
		.sign(snsCertificate().privateKey, "base64");
	return message;
}
