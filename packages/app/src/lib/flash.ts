import { BRAND_ASSET_MESSAGES } from "./domain/brand-asset";
import {
	REGION_ONLY_ONE_FOR_OPEN_INCIDENT,
	SERVICE_REGIONS_REQUIRED,
} from "./domain/regions";
import {
	INVALID_TWO_FACTOR_CODE,
	TWO_FACTOR_ALREADY_OFF,
	TWO_FACTOR_ALREADY_ON,
	TWO_FACTOR_NOT_READY,
	TWO_FACTOR_REQUIRED_BY_ADMIN,
	TWO_FACTOR_SECRET_UNREADABLE,
} from "./domain/totp";
import type { Role } from "./domain/types";
import type { AppError, ErrorCode } from "./errors";
import catalog from "./flash-messages.json";
import {
	ALERT_INTEGRATION_CHANGED,
	ALERT_INTEGRATION_IN_USE,
	ALERT_INTEGRATION_LIMIT_REACHED,
	ALERT_PUBLIC_KEY_INVALID,
} from "./services/alert-integrations";
import {
	ALERT_PUBLIC_TEXT_REQUIRED,
	ALERT_RESOLVE_NEEDS_KEY,
	ALERT_SOURCE_CHANGED,
	ALERT_SOURCE_LIMIT_REACHED,
	ALERT_SOURCE_REGIONS_REQUIRED,
} from "./services/alert-sources";
import {
	ALERT_ALREADY_RESOLVED,
	ALERT_ALREADY_ROUTED,
	ALERT_CHANGED,
} from "./services/alerts";
import { DEVELOPMENT_MODE_REQUIRED } from "./services/development";
import {
	WEBHOOK_DELIVERY_NOT_FAILED,
	WEBHOOK_ENDPOINT_CHANGED,
	WEBHOOK_LIMIT_REACHED,
	WEBHOOK_URL_PRIVATE,
} from "./services/webhooks";

export type FlashKind = "notice" | "error";

export type FlashCode = keyof typeof catalog;

export interface FlashEntry {
	id: string;
	kind: FlashKind;
	text: string;
}

const MESSAGES = catalog as Record<FlashCode, FlashEntry>;

/** Exact AppError messages that map to a catalog code. */
const MESSAGE_CODES: Record<string, FlashCode> = {
	"Invalid setup token": "invalid_setup_token",
	"Setup has already been completed": "setup_completed",
	"Current password is incorrect": "current_password_incorrect",
	[INVALID_TWO_FACTOR_CODE]: "invalid_two_factor",
	[TWO_FACTOR_ALREADY_ON]: "two_factor_already_on",
	[TWO_FACTOR_ALREADY_OFF]: "two_factor_already_off",
	[TWO_FACTOR_REQUIRED_BY_ADMIN]: "two_factor_required_by_admin",
	[TWO_FACTOR_SECRET_UNREADABLE]: "two_factor_secret_unreadable",
	[TWO_FACTOR_NOT_READY]: "two_factor_not_ready",
	"Maintenance requires scheduledStart and scheduledEnd":
		"maintenance_window_required",
	"Write a reason before you delete the incident.": "delete_reason_required",
	"This invite link is not valid. Ask an admin for a new invite.":
		"invite_invalid",
	"You cannot remove the last admin": "last_admin",
	"A member with that email already exists": "member_email_exists",
	"A region with that name already exists": "region_name_taken",
	[SERVICE_REGIONS_REQUIRED]: "service_regions_required",
	[REGION_ONLY_ONE_FOR_OPEN_INCIDENT]: "region_only_one_for_open_incident",
	"scheduledEnd must be after scheduledStart": "scheduled_end_before_start",
	"Subscriptions are not enabled": "subscriptions_disabled",
	"We couldn't send the confirmation. Please try again later.":
		"confirmation_not_sent",
	"You do not have permission to do that": "forbidden",
	"Authentication required": "unauthorized",
	"The data store is unavailable": "unavailable",
	"This draft was already approved": "draft_already_approved",
	"This draft was already discarded": "draft_already_discarded",
	"Somebody else reviewed this draft at the same time. Reload the draft.":
		"draft_reviewed_meanwhile",
	"Set ENCRYPTION_KEY on the server before you save provider credentials.":
		"encryption_key_missing",
	"Somebody else changed these notification settings. Reload the page.":
		"notification_settings_changed",
	"Somebody else changed the queue settings. Reload the page.":
		"notification_queue_changed",
	"The connection URI is not correct for this provider.": "queue_uri_invalid",
	"Somebody changed this agent. Examine the new values and save again.":
		"agent_changed",
	[BRAND_ASSET_MESSAGES.logo.type]: "logo_type",
	[BRAND_ASSET_MESSAGES.logo.size]: "logo_too_large",
	[BRAND_ASSET_MESSAGES.logo.svg]: "logo_svg",
	[BRAND_ASSET_MESSAGES.favicon.type]: "favicon_type",
	[BRAND_ASSET_MESSAGES.favicon.size]: "favicon_too_large",
	[BRAND_ASSET_MESSAGES.favicon.svg]: "favicon_svg",
	[DEVELOPMENT_MODE_REQUIRED]: "development_mode_required",
	[WEBHOOK_ENDPOINT_CHANGED]: "webhook_endpoint_changed",
	[WEBHOOK_LIMIT_REACHED]: "webhook_limit_reached",
	[WEBHOOK_URL_PRIVATE]: "webhook_url_private",
	[WEBHOOK_DELIVERY_NOT_FAILED]: "webhook_delivery_not_failed",
	[ALERT_ALREADY_RESOLVED]: "alert_already_resolved",
	[ALERT_ALREADY_ROUTED]: "alert_already_routed",
	[ALERT_CHANGED]: "alert_changed",
	[ALERT_SOURCE_CHANGED]: "alert_source_changed",
	[ALERT_INTEGRATION_CHANGED]: "alert_integration_changed",
	[ALERT_SOURCE_LIMIT_REACHED]: "alert_source_limit_reached",
	[ALERT_INTEGRATION_LIMIT_REACHED]: "alert_integration_limit_reached",
	[ALERT_INTEGRATION_IN_USE]: "alert_integration_in_use",
	[ALERT_RESOLVE_NEEDS_KEY]: "alert_resolve_needs_key",
	[ALERT_PUBLIC_TEXT_REQUIRED]: "alert_public_text_required",
	[ALERT_SOURCE_REGIONS_REQUIRED]: "alert_source_regions_required",
	[ALERT_PUBLIC_KEY_INVALID]: "alert_public_key_invalid",
};

const ERROR_CODE_FLASH: Record<ErrorCode, FlashCode> = {
	bad_request: "validation_failed",
	unauthorized: "unauthorized",
	forbidden: "forbidden",
	not_found: "not_found",
	conflict: "conflict",
	unavailable: "unavailable",
};

const ROLE_FLASH: Record<Role, FlashCode> = {
	viewer: "role_required_viewer",
	editor: "role_required_editor",
	admin: "role_required_admin",
};

/** Returns a catalog entry for a flash code, if it exists. */
export function flashEntry(code: string | undefined): FlashEntry | undefined {
	if (!code || !(code in MESSAGES)) {
		return undefined;
	}
	return MESSAGES[code as FlashCode];
}

/** Flash code for a missing-role redirect. */
export function roleFlashCode(role: Role): FlashCode {
	return ROLE_FLASH[role];
}

/** Flash code for an expected application error. */
export function flashCodeForError(error: AppError): FlashCode {
	return MESSAGE_CODES[error.message] ?? ERROR_CODE_FLASH[error.code];
}

/** Returns the display text when the query value is a known flash code. */
export function readFlash(
	kind: FlashKind,
	code: string | undefined,
): string | undefined {
	const entry = flashEntry(code);
	if (!entry || entry.kind !== kind) {
		return undefined;
	}
	return entry.text;
}

/** Appends a flash code (`notice` or `error`) to a path. */
export function flash(path: string, code: FlashCode): string {
	const entry = MESSAGES[code];
	const separator = path.includes("?") ? "&" : "?";
	return `${path}${separator}${entry.kind}=${encodeURIComponent(code)}`;
}

/** Resolves flash query codes into display text. */
export function resolveFlash(params: { notice?: string; error?: string }): {
	notice?: string;
	error?: string;
} {
	const notice = readFlash("notice", params.notice);
	const error = readFlash("error", params.error);
	return {
		...(notice ? { notice } : {}),
		...(error ? { error } : {}),
	};
}
