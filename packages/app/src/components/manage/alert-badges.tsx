import {
	ALERT_PRIORITY_LABELS,
	ALERT_STATUS_LABELS,
} from "@/lib/domain/alert-text";
import type { AlertPriority, AlertStatus } from "@/lib/domain/types";

const pill =
	"ic-badge inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

const PRIORITY_TEXT: Record<AlertPriority, string> = {
	critical: "text-major",
	high: "text-partial",
	medium: "text-degraded",
	low: "text-muted",
};

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
	return (
		<span className={pill}>
			<span
				className={`inline-block size-2 shrink-0 rounded-full ${
					status === "firing" ? "bg-major" : "bg-operational"
				}`}
				aria-hidden
			/>
			{ALERT_STATUS_LABELS[status]}
		</span>
	);
}

export function AlertPriorityBadge({ priority }: { priority: AlertPriority }) {
	return (
		<span className={`${pill} ${PRIORITY_TEXT[priority]}`}>
			{ALERT_PRIORITY_LABELS[priority]}
		</span>
	);
}
