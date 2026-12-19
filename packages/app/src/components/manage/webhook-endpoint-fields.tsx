import { WEBHOOK_EVENT_TYPES, type WebhookEventType } from "@/lib/domain/types";
import { WEBHOOK_EVENT_TEXT } from "@/lib/domain/webhook-text";
import { Field, inputClass } from "./ui";

/** The URL, the description and the events of a webhook endpoint. */
export function WebhookEndpointFields({
	idPrefix,
	url,
	description,
	eventTypes,
}: {
	idPrefix: string;
	url?: string;
	description?: string;
	eventTypes?: readonly WebhookEventType[];
}) {
	return (
		<>
			<Field
				label="URL"
				htmlFor={`${idPrefix}-url`}
				hint="The server sends a POST request with a JSON body to this URL."
			>
				<input
					id={`${idPrefix}-url`}
					name="url"
					type="url"
					required
					maxLength={2000}
					placeholder="https://example.com/webhooks/status"
					defaultValue={url}
					className={inputClass}
				/>
			</Field>
			<Field label="Description" htmlFor={`${idPrefix}-description`}>
				<input
					id={`${idPrefix}-description`}
					name="description"
					maxLength={200}
					defaultValue={description ?? ""}
					className={inputClass}
				/>
			</Field>
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">Events</legend>
				{WEBHOOK_EVENT_TYPES.map((type) => (
					<label key={type} className="flex items-start gap-2 text-sm">
						<input
							type="checkbox"
							name="eventTypes"
							value={type}
							defaultChecked={eventTypes?.includes(type)}
							className="mt-0.5 size-4 accent-brand"
						/>
						<span>
							<span className="font-medium">
								{WEBHOOK_EVENT_TEXT[type].label}
							</span>{" "}
							<code className="text-xs text-muted">{type}</code>
							<span className="block text-xs text-muted">
								{WEBHOOK_EVENT_TEXT[type].description}
							</span>
						</span>
					</label>
				))}
			</fieldset>
		</>
	);
}
