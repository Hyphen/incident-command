"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { AlertIntegrationState } from "@/app/manage/actions";
import { INBOUND_PROVIDER_LABELS } from "@/lib/domain/alert-text";
import { INBOUND_PROVIDERS, type InboundProvider } from "@/lib/domain/types";
import { AlertIntegrationFields } from "./alert-integration-fields";
import { OneTimeSecret } from "./one-time-secret";
import { buttonClass, Field, Flash, Select } from "./ui";

type Action = (
	state: AlertIntegrationState,
	form: FormData,
) => Promise<AlertIntegrationState>;

/** Adds an inbound email provider and shows its route URL one time. */
export function CreateAlertIntegrationForm({
	action,
	canStoreSecrets,
}: {
	action: Action;
	canStoreSecrets: boolean;
}) {
	const [state, formAction, pending] = useActionState(action, {});
	const [provider, setProvider] = useState<InboundProvider>("sendgrid");
	return (
		<div className="space-y-4">
			{state.url && (
				<div className="space-y-2">
					<OneTimeSecret
						key={state.url}
						label="The URL for the provider. Copy it now: the page does not show it again."
						value={state.url}
					/>
					<Link
						href={`/manage/settings/alerts/integrations/${state.id}`}
						className="text-sm underline hover:text-fg"
					>
						Open the setup steps
					</Link>
				</div>
			)}
			<Flash error={state.error} />
			<form action={formAction} className="space-y-4">
				<Field label="Provider" htmlFor="new-integration-provider">
					<Select
						id="new-integration-provider"
						name="provider"
						value={provider}
						onChange={(event) =>
							setProvider(event.target.value as InboundProvider)
						}
					>
						{INBOUND_PROVIDERS.map((value) => (
							<option
								key={value}
								value={value}
								disabled={value === "resend" && !canStoreSecrets}
							>
								{INBOUND_PROVIDER_LABELS[value]}
							</option>
						))}
					</Select>
				</Field>
				<AlertIntegrationFields
					key={provider}
					idPrefix="new-integration"
					provider={provider}
				/>
				<button
					type="submit"
					disabled={pending}
					className={buttonClass.primary}
				>
					{pending ? "Adding…" : "Add email provider"}
				</button>
			</form>
		</div>
	);
}
