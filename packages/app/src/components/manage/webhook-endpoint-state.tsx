import { LocalTime } from "@/components/time";
import type { PublicWebhookEndpoint } from "@/lib/domain/types";

/** The state of an endpoint: enabled, failing, or disabled. */
export function WebhookEndpointState({
	endpoint,
}: {
	endpoint: PublicWebhookEndpoint;
}) {
	if (!endpoint.enabled) {
		return (
			<span className="text-xs text-major">
				{endpoint.disabledReason === "failures"
					? "Disabled after failures"
					: "Disabled"}
			</span>
		);
	}
	if (endpoint.failingSince) {
		return (
			<span className="text-xs text-degraded">
				Failing since <LocalTime iso={endpoint.failingSince} />
			</span>
		);
	}
	return <span className="text-xs text-operational">Enabled</span>;
}
