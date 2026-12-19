import type { InboundEmail, InboundRejection } from "../domain/types";
import type { InboundHttp } from "./http";

/** The verified request of a provider: the headers and the raw body. */
export interface InboundRequest {
	headers: Headers;
	body: Buffer;
}

export type AdapterResult =
	| { kind: "email"; email: InboundEmail }
	| {
			kind: "handled";
			note:
				| "subscription_confirmed"
				| "unsubscribed"
				| "not_an_email"
				| "spam"
				| "virus";
	  }
	| { kind: "rejected"; reason: InboundRejection }
	| { kind: "retry"; reason: InboundRejection };

export interface AdapterContext {
	integration: {
		id: string;
		domain: string;
		options: Record<string, string>;
		/** The decrypted secrets. */
		secrets: Record<string, string>;
	};
	now: Date;
	http: InboundHttp;
	/** Records the state of the SNS subscription. */
	setConfirmed(confirmed: boolean): Promise<void>;
}

export type InboundAdapter = (
	request: InboundRequest,
	ctx: AdapterContext,
) => Promise<AdapterResult>;

/** The most recipients that the server examines for one email. */
export const MAX_RECIPIENTS = 20;

const ADDRESS = /[^\s<>,;:"()[\]@]+@[^\s<>,;:"()[\]@]+/g;

/** The email addresses in header values or address lists, in lower case, without duplicates. */
export function parseAddresses(
	values: readonly (string | null | undefined)[],
): string[] {
	const found = new Set<string>();
	for (const value of values) {
		for (const match of (value ?? "").matchAll(ADDRESS)) {
			found.add(match[0].toLowerCase());
		}
	}
	return [...found].slice(0, MAX_RECIPIENTS);
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

function decodeEntity(entity: string): string {
	if (entity.startsWith("#")) {
		const code =
			entity[1] === "x" || entity[1] === "X"
				? Number.parseInt(entity.slice(2), 16)
				: Number.parseInt(entity.slice(1), 10);
		return Number.isInteger(code) && code > 0 && code <= 0x10ffff
			? String.fromCodePoint(code)
			: "";
	}
	return ENTITIES[entity.toLowerCase()] ?? `&${entity};`;
}

const BLOCK_TAGS = new Set([
	"br",
	"p",
	"div",
	"tr",
	"li",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"table",
]);

/**
 * Plain text from HTML in one linear pass. It drops `script` and `style`
 * content, puts a line break for block tags, removes each tag and decodes
 * entities. The result is text for display, never HTML.
 */
export function htmlToText(html: string): string {
	let out = "";
	let index = 0;
	while (index < html.length) {
		const open = html.indexOf("<", index);
		if (open < 0) {
			out += html.slice(index);
			break;
		}
		out += html.slice(index, open);
		const close = html.indexOf(">", open);
		if (close < 0) {
			break;
		}
		const tag = html
			.slice(open + 1, close)
			.trim()
			.toLowerCase();
		const name = /^\/?([a-z0-9]+)/.exec(tag)?.[1] ?? "";
		index = close + 1;
		if ((name === "script" || name === "style") && !tag.startsWith("/")) {
			const end = new RegExp(`</${name}`, "gi");
			end.lastIndex = index;
			index = end.exec(html)?.index ?? html.length;
		} else if (BLOCK_TAGS.has(name)) {
			out += "\n";
		}
	}
	return out
		.replace(
			/&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});/g,
			(_, entity: string) => decodeEntity(entity),
		)
		.replace(/[ \t\f\v\r]+/g, " ")
		.replace(/ *\n */g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** The Message-ID without the angle brackets, or undefined. */
export function cleanMessageId(
	value: string | null | undefined,
): string | undefined {
	const id = (value ?? "").trim().replace(/^<|>$/g, "").trim();
	return id === "" ? undefined : id.slice(0, 500);
}

/**
 * The value of one header in a block of raw header lines. Folded lines are
 * joined. Returns undefined when the header is absent.
 */
export function headerValue(raw: string, name: string): string | undefined {
	const lines = raw.replace(/\r\n/g, "\n").split("\n");
	const prefix = `${name.toLowerCase()}:`;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] as string;
		if (!line.toLowerCase().startsWith(prefix)) {
			continue;
		}
		let value = line.slice(prefix.length);
		while (i + 1 < lines.length && /^[ \t]/.test(lines[i + 1] as string)) {
			i++;
			value += ` ${(lines[i] as string).trim()}`;
		}
		return value.trim();
	}
	return undefined;
}
