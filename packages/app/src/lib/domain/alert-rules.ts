import type {
	AlertPriority,
	AlertRules,
	AlertSource,
	AlertStatus,
	InboundEmail,
	IncidentImpact,
} from "./types";

export const ALERT_TITLE_MAX = 200;
export const ALERT_DESCRIPTION_MAX = 10_000;
export const ALERT_DEDUP_KEY_MAX = 200;

/** The rules of a new source: each email is a new alert that stays firing. */
export const DEFAULT_ALERT_RULES: AlertRules = {
	dedup: { mode: "message" },
	strip: [],
	priority: [],
};

/** The impact of a draft or an incident that an alert of this priority creates. */
export const IMPACT_FOR_PRIORITY: Record<AlertPriority, IncidentImpact> = {
	critical: "critical",
	high: "major",
	medium: "minor",
	low: "none",
};

export interface AlertMapping {
	title: string;
	description: string;
	status: AlertStatus;
	priority: AlertPriority;
	/** The full key. The open key hashes it. The alert keeps the first `ALERT_DEDUP_KEY_MAX` characters. */
	dedupKey: string;
}

// Control characters, which include CR, LF and NUL.
const CONTROL = /\p{Cc}+/gu;

/** One line of text: no control characters, white space joined, clipped. */
export function cleanLine(value: string, max: number): string {
	return value.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

type RuleField = "subject" | "text";

/** The subject and the body in lower case. Each one is made one time, when a rule needs it. */
function lowerFields(email: InboundEmail): (name: RuleField) => string {
	const cache: Partial<Record<RuleField, string>> = {};
	return (name) => {
		cache[name] ??= email[name].toLowerCase();
		return cache[name];
	};
}

function matches(
	value: string,
	match: "contains" | "starts_with",
	needle: string,
): boolean {
	const lower = needle.toLowerCase();
	return match === "contains" ? value.includes(lower) : value.startsWith(lower);
}

/**
 * The subject as a deduplication key: the strip texts removed, `Re:` and
 * `Fwd:` removed at the start, white space joined, in lower case.
 */
export function normalizeSubject(
	subject: string,
	strip: readonly string[],
): string {
	let value = cleanLine(subject, 2000).toLowerCase();
	for (const text of strip) {
		value = value.split(text.toLowerCase()).join(" ");
	}
	value = value.replace(/\s+/g, " ").trim();
	for (;;) {
		const next = value.replace(/^(re|fwd?):\s*/, "");
		if (next === value) {
			return value;
		}
		value = next;
	}
}

function extract(
	value: string,
	after: string,
	until: string | undefined,
): string {
	const marker = after.toLowerCase();
	const start = value.indexOf(marker);
	if (start < 0) {
		return "";
	}
	let rest = value.slice(start + marker.length);
	const lineEnd = rest.indexOf("\n");
	if (lineEnd >= 0) {
		rest = rest.slice(0, lineEnd);
	}
	if (until) {
		const end = rest.indexOf(until.toLowerCase());
		if (end >= 0) {
			rest = rest.slice(0, end);
		}
	}
	return rest.trim();
}

function dedupKey(
	rules: AlertRules,
	email: InboundEmail,
	field: (name: RuleField) => string,
): string {
	const dedup = rules.dedup;
	let key: string;
	switch (dedup.mode) {
		case "message":
			key = "";
			break;
		case "subject": {
			const strip = [...rules.strip];
			if (rules.resolve?.field === "subject") {
				strip.push(...rules.resolve.values);
			}
			key = normalizeSubject(email.subject, strip);
			break;
		}
		case "source":
			key = "source";
			break;
		case "extract":
			key = extract(field(dedup.field), dedup.after, dedup.until);
			break;
	}
	return key || `message:${email.deliveryKey}`;
}

/** Applies the rules of a source to one email. */
export function mapEmail(
	source: Pick<AlertSource, "rules" | "defaultPriority">,
	email: InboundEmail,
): AlertMapping {
	const { rules } = source;
	const field = lowerFields(email);
	const resolve = rules.resolve;
	let resolved = false;
	if (resolve) {
		const value = field(resolve.field);
		resolved = resolve.values.some((text) =>
			matches(value, resolve.match, text),
		);
	}
	const rule = rules.priority.find((candidate) =>
		candidate.contains.some((value) =>
			field(candidate.field).includes(value.toLowerCase()),
		),
	);
	return {
		title: cleanLine(email.subject, ALERT_TITLE_MAX) || "(no subject)",
		description: email.text.trim().slice(0, ALERT_DESCRIPTION_MAX),
		status: resolved ? "resolved" : "firing",
		priority: rule?.priority ?? source.defaultPriority,
		dedupKey: dedupKey(rules, email, field),
	};
}
