import { createVerify, X509Certificate } from "node:crypto";
import type { InboundHttp } from "./http";
import { snsRegion } from "./http";

/** The fields of an SNS message that the verification reads. */
export interface SnsMessage {
	Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation";
	MessageId: string;
	TopicArn: string;
	Message: string;
	Timestamp: string;
	SignatureVersion: string;
	Signature: string;
	SigningCertURL: string;
	Subject?: string;
	SubscribeURL?: string;
	Token?: string;
}

export const SNS_MESSAGE_TYPES = [
	"Notification",
	"SubscriptionConfirmation",
	"UnsubscribeConfirmation",
] as const;

/** SNS stops its retries after one hour. Older messages are refused. */
export const SNS_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const CERT_TIMEOUT_MS = 5000;
const CERT_MAX_BYTES = 16 * 1024;
export const CERT_CACHE_SIZE = 8;
export const CERT_CACHE_MS = 24 * 60 * 60 * 1000;

const certificates = new Map<string, { cert: X509Certificate; at: number }>();

/**
 * The region of an SNS URL: `https://sns.<region>.amazonaws.com/...` (or
 * `.amazonaws.com.cn`) with no port and no credentials.
 */
export function snsHost(value: string): { region: string } | undefined {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return undefined;
	}
	const region = snsRegion(url.hostname);
	return url.protocol === "https:" &&
		url.port === "" &&
		url.username === "" &&
		url.password === "" &&
		region
		? { region }
		: undefined;
}

/** The region in an SNS topic ARN. */
export function topicRegion(arn: string): string {
	return arn.split(":")[3] as string;
}

/** The string that SNS signs, as the AWS documentation gives it. */
export function stringToSign(message: SnsMessage): string {
	const keys =
		message.Type === "Notification"
			? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
			: [
					"Message",
					"MessageId",
					"SubscribeURL",
					"Timestamp",
					"Token",
					"TopicArn",
					"Type",
				];
	let out = "";
	for (const key of keys) {
		const value = message[key as keyof SnsMessage];
		if (value !== undefined) {
			out += `${key}\n${value}\n`;
		}
	}
	return out;
}

async function certificate(
	url: string,
	http: InboundHttp,
	now: number,
): Promise<X509Certificate> {
	const cached = certificates.get(url);
	if (cached && now - cached.at < CERT_CACHE_MS) {
		return cached.cert;
	}
	const response = await http({
		url,
		timeoutMs: CERT_TIMEOUT_MS,
		maxBytes: CERT_MAX_BYTES,
	});
	if (response.status !== 200) {
		throw new Error(
			`The certificate request returned status ${response.status}`,
		);
	}
	const cert = new X509Certificate(response.body);
	if (certificates.size >= CERT_CACHE_SIZE) {
		certificates.delete(certificates.keys().next().value as string);
	}
	certificates.set(url, { cert, at: now });
	return cert;
}

/**
 * Verifies the signature of an SNS message with only `node:crypto`. The
 * certificate must come from the SNS host of the region of the topic.
 * Throws when the certificate cannot be read, so the caller can retry.
 */
export async function verifySnsMessage(
	message: SnsMessage,
	http: InboundHttp,
	now: Date,
): Promise<"ok" | "certificate" | "signature" | "timestamp"> {
	const host = snsHost(message.SigningCertURL);
	// A query or a fragment is refused, so each certificate has one cache key.
	const url = host ? new URL(message.SigningCertURL) : undefined;
	if (
		!host ||
		host.region !== topicRegion(message.TopicArn) ||
		!url?.pathname.endsWith(".pem") ||
		url.search !== "" ||
		url.hash !== ""
	) {
		return "certificate";
	}
	const cert = await certificate(message.SigningCertURL, http, now.getTime());
	const time = now.getTime();
	if (time < Date.parse(cert.validFrom) || time > Date.parse(cert.validTo)) {
		return "certificate";
	}
	const algorithm =
		message.SignatureVersion === "1" ? "RSA-SHA1" : "RSA-SHA256";
	const valid = createVerify(algorithm)
		.update(stringToSign(message))
		.verify(cert.publicKey, message.Signature, "base64");
	if (!valid) {
		return "signature";
	}
	const sentAt = Date.parse(message.Timestamp);
	if (!(time - sentAt <= SNS_MAX_AGE_MS)) {
		return "timestamp";
	}
	return "ok";
}
