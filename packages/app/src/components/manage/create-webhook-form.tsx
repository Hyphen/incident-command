"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { CreateWebhookState } from "@/app/manage/actions";
import { OneTimeSecret } from "./one-time-secret";
import { buttonClass, Flash } from "./ui";
import { WebhookEndpointFields } from "./webhook-endpoint-fields";

type Action = (
	state: CreateWebhookState,
	form: FormData,
) => Promise<CreateWebhookState>;

/** Adds a webhook endpoint and shows its signing secret. */
export function CreateWebhookForm({ action }: { action: Action }) {
	const [state, formAction, pending] = useActionState(action, {});
	return (
		<div className="space-y-4">
			{state.secret && (
				<div className="space-y-2">
					<OneTimeSecret
						key={state.secret}
						label={`Signing secret for ${state.url}. Use it to verify each request.`}
						value={state.secret}
					/>
					<Link
						href={`/manage/settings/webhooks/${state.id}`}
						className="text-sm underline hover:text-fg"
					>
						Open the endpoint
					</Link>
				</div>
			)}
			<Flash error={state.error} />
			<form action={formAction} className="space-y-4">
				<WebhookEndpointFields idPrefix="new-webhook" />
				<button
					type="submit"
					disabled={pending}
					className={buttonClass.primary}
				>
					{pending ? "Adding…" : "Add endpoint"}
				</button>
			</form>
		</div>
	);
}
