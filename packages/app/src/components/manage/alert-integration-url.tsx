"use client";

import { useActionState } from "react";
import type { AlertIntegrationState } from "@/app/manage/actions";
import { OneTimeSecret } from "./one-time-secret";
import { buttonClass, Flash } from "./ui";

type Action = (
	state: AlertIntegrationState,
	form: FormData,
) => Promise<AlertIntegrationState>;

/** Replaces the route URL of an integration and shows the new URL one time. */
export function AlertIntegrationUrl({
	action,
	integrationId,
}: {
	action: Action;
	integrationId: string;
}) {
	const [state, formAction, pending] = useActionState(action, {});
	return (
		<div className="space-y-3">
			{state.url && (
				<OneTimeSecret
					key={state.url}
					label="The new URL. Set it in the provider now: the old URL does not work."
					value={state.url}
				/>
			)}
			<Flash error={state.error} />
			<form action={formAction}>
				<input type="hidden" name="id" value={integrationId} />
				<button
					type="submit"
					disabled={pending}
					className={buttonClass.secondary}
					onClick={(event) => {
						if (
							!window.confirm(
								"Make a new URL? The provider stops at the old URL until you set the new one.",
							)
						) {
							event.preventDefault();
						}
					}}
				>
					{pending ? "Making…" : "Make a new URL"}
				</button>
			</form>
		</div>
	);
}
