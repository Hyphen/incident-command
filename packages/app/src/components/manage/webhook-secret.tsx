"use client";

import { useActionState } from "react";
import type { WebhookSecretState } from "@/app/manage/actions";
import { OneTimeSecret } from "./one-time-secret";
import { buttonClass, Flash } from "./ui";

type Action = (
	state: WebhookSecretState,
	form: FormData,
) => Promise<WebhookSecretState>;

/** Shows the signing secret on request, and replaces it. */
export function WebhookSecret({
	action,
	endpointId,
}: {
	action: Action;
	endpointId: string;
}) {
	const [state, formAction, pending] = useActionState(action, {});
	return (
		<div className="space-y-4">
			{state.secret && (
				<OneTimeSecret
					key={state.secret}
					label={
						state.rotated
							? "New signing secret. For 24 hours, each request also has a signature with the old secret."
							: "Signing secret"
					}
					value={state.secret}
				/>
			)}
			<Flash error={state.error} />
			<form action={formAction} className="flex flex-wrap gap-2">
				<input type="hidden" name="id" value={endpointId} />
				<button
					type="submit"
					name="intent"
					value="reveal"
					disabled={pending}
					className={buttonClass.secondary}
				>
					Show secret
				</button>
				<button
					type="submit"
					name="intent"
					value="rotate"
					disabled={pending}
					onClick={(event) => {
						if (
							!window.confirm(
								"Rotate the signing secret? Your receiver must change to the new secret in 24 hours.",
							)
						) {
							event.preventDefault();
						}
					}}
					className={buttonClass.secondary}
				>
					Rotate secret
				</button>
			</form>
		</div>
	);
}
