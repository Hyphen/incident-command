import {
	ALERT_DESCRIPTION_MAX,
	ALERT_TITLE_MAX,
	cleanLine,
	DEFAULT_ALERT_RULES,
	mapEmail,
	normalizeSubject,
} from "@/lib/domain/alert-rules";
import type { AlertRules, InboundEmail } from "@/lib/domain/types";

function email(overrides: Partial<InboundEmail> = {}): InboundEmail {
	return {
		provider: "sendgrid",
		deliveryKey: "m:abc@example.com",
		recipients: ["token@alerts.example.com"],
		from: "monitor@example.com",
		subject: "High CPU on db-1",
		text: "CPU is at 95%.\nHost: db-1\n",
		receivedAt: "2026-11-02T12:00:00.000Z",
		attachmentCount: 0,
		...overrides,
	};
}

function map(
	rules: Partial<AlertRules>,
	overrides: Partial<InboundEmail> = {},
) {
	return mapEmail(
		{ rules: { ...DEFAULT_ALERT_RULES, ...rules }, defaultPriority: "high" },
		email(overrides),
	);
}

describe("mapEmail", () => {
	it("follows the default mode of incident.io: subject, body, a new key for each email", () => {
		expect(map({})).toEqual({
			title: "High CPU on db-1",
			description: "CPU is at 95%.\nHost: db-1",
			status: "firing",
			priority: "high",
			dedupKey: "message:m:abc@example.com",
		});
	});

	it("cleans and clips the title, and names an empty subject", () => {
		expect(map({}, { subject: "a\r\nb\u0000c" }).title).toBe("a b c");
		expect(map({}, { subject: "x".repeat(500) }).title).toHaveLength(
			ALERT_TITLE_MAX,
		);
		expect(map({}, { subject: " \r\n " }).title).toBe("(no subject)");
		expect(
			map({}, { text: "y".repeat(ALERT_DESCRIPTION_MAX + 5) }).description,
		).toHaveLength(ALERT_DESCRIPTION_MAX);
	});

	it.each([
		[
			"subject",
			{ dedup: { mode: "subject" }, strip: ["[FIRING:1]"] },
			"[FIRING:1] High CPU   db-1",
			"high cpu db-1",
		],
		["source", { dedup: { mode: "source" } }, "Anything", "source"],
		[
			"extract to the until text",
			{
				dedup: {
					mode: "extract",
					field: "subject",
					after: "Alert:",
					until: "(",
				},
			},
			"Alert: Disk FULL (sev 2)",
			"disk full",
		],
		[
			"extract to the end of the line",
			{ dedup: { mode: "extract", field: "text", after: "host:" } },
			"x",
			"db-1",
		],
		[
			"extract with an until text that is absent",
			{
				dedup: { mode: "extract", field: "subject", after: "id ", until: "]" },
			},
			"Check id 42",
			"42",
		],
		[
			"extract without the after text uses the message key",
			{ dedup: { mode: "extract", field: "subject", after: "nothing" } },
			"x",
			"message:m:abc@example.com",
		],
	] as const)("makes the key in %s mode", (_name, rules, subject, key) => {
		expect(map(rules as Partial<AlertRules>, { subject }).dedupKey).toBe(key);
	});

	it("gives a firing and a resolved email the same subject key", () => {
		const rules: Partial<AlertRules> = {
			dedup: { mode: "subject" },
			strip: ["[FIRING:1]"],
			resolve: {
				field: "subject",
				match: "starts_with",
				values: ["[RESOLVED]"],
			},
		};
		const firing = map(rules, { subject: "[FIRING:1] High CPU db-1" });
		const resolved = map(rules, { subject: "[resolved] High CPU db-1" });
		expect(firing.status).toBe("firing");
		expect(resolved.status).toBe("resolved");
		expect(resolved.dedupKey).toBe(firing.dedupKey);
	});

	it("resolves on text that the body contains", () => {
		const rules: Partial<AlertRules> = {
			dedup: { mode: "source" },
			resolve: { field: "text", match: "contains", values: ["state: ok"] },
		};
		expect(map(rules, { text: "State: OK" }).status).toBe("resolved");
		expect(map(rules, { text: "State: bad" }).status).toBe("firing");
	});

	it("takes the priority of the first rule that matches", () => {
		const rules: Partial<AlertRules> = {
			priority: [
				{ priority: "critical", field: "subject", contains: ["P1", "SEV1"] },
				{ priority: "low", field: "text", contains: ["cpu"] },
			],
		};
		expect(map(rules, { subject: "sev1: down" }).priority).toBe("critical");
		expect(map(rules).priority).toBe("low");
		expect(map(rules, { text: "disk" }).priority).toBe("high");
	});

	it("finds a marker whose lower case form is longer", () => {
		// "İ" becomes two characters in lower case.
		const key = map(
			{ dedup: { mode: "extract", field: "subject", after: "İD:" } },
			{ subject: "İD: db-1" },
		);
		expect(key.dedupKey).toBe("db-1");
	});
});

describe("normalizeSubject", () => {
	it.each([
		["Re: Fwd: RE: High CPU", [], "high cpu"],
		["FW: x", [], "x"],
		["[warn]  Disk\tfull", ["[WARN]"], "disk full"],
	])("normalizes %j", (subject, strip, expected) => {
		expect(normalizeSubject(subject, strip)).toBe(expected);
	});
});

describe("cleanLine", () => {
	it("removes control characters and clips", () => {
		expect(cleanLine("a\tb\r\nc", 3)).toBe("a b");
	});
});
