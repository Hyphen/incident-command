import PostalMime, { type Address } from "postal-mime";
import { htmlToText } from "./inbound-email";

/** The parts of a raw MIME message that the alert feature uses. */
export interface ParsedMime {
	from: string;
	to: string[];
	subject: string;
	text: string;
	messageId?: string;
	attachmentCount: number;
}

function addresses(list: readonly Address[] | undefined): string[] {
	return (list ?? []).flatMap((entry) =>
		entry.group ? entry.group.map((member) => member.address) : [entry.address],
	);
}

/**
 * Parses a raw MIME message. This is the only module that imports
 * `postal-mime`. The adapters load it with a dynamic `import()`.
 */
export async function parseMime(raw: Buffer): Promise<ParsedMime> {
	const email = await PostalMime.parse(raw, {
		attachmentEncoding: "arraybuffer",
		maxNestingDepth: 32,
		maxPartCount: 200,
	});
	const from = email.from;
	const parsed: ParsedMime = {
		from: from ? (from.address ?? from.name) : "",
		to: [...addresses(email.to), ...addresses(email.cc)],
		subject: email.subject ?? "",
		text: email.text?.trim() ? email.text : htmlToText(email.html ?? ""),
		attachmentCount: email.attachments.length,
	};
	if (email.messageId) {
		parsed.messageId = email.messageId;
	}
	return parsed;
}
