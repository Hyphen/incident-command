import type { InboundProvider } from "@/lib/domain/types";
import { Field, inputClass } from "./ui";

/**
 * The fields of an inbound email provider. On a saved integration, an empty
 * secret field keeps the saved secret.
 */
export function AlertIntegrationFields({
	idPrefix,
	provider,
	name,
	domain,
	publicKey,
	topicArn,
	saved,
}: {
	idPrefix: string;
	provider: InboundProvider;
	name?: string;
	domain?: string;
	publicKey?: string;
	topicArn?: string;
	/** True on a saved integration. */
	saved?: boolean;
}) {
	const id = (field: string) => `${idPrefix}-${field}`;
	return (
		<>
			<Field label="Name" htmlFor={id("name")}>
				<input
					id={id("name")}
					name="name"
					required
					maxLength={80}
					defaultValue={name}
					className={inputClass}
				/>
			</Field>
			<Field
				label="Domain"
				htmlFor={id("domain")}
				hint="The domain of the source addresses. The provider receives the mail for this domain."
			>
				<input
					id={id("domain")}
					name="domain"
					required
					maxLength={253}
					defaultValue={domain}
					placeholder="alerts.example.com"
					className={inputClass}
				/>
			</Field>
			{provider === "sendgrid" && (
				<Field
					label="Public key of the security policy"
					htmlFor={id("public-key")}
					hint="Optional, but recommended. With the key, the server refuses each request without a valid SendGrid signature."
				>
					<textarea
						id={id("public-key")}
						name="publicKey"
						rows={3}
						defaultValue={publicKey ?? ""}
						className={`${inputClass} font-mono text-xs`}
					/>
				</Field>
			)}
			{provider === "ses" && (
				<Field
					label="SNS topic ARN"
					htmlFor={id("topic")}
					hint="The server accepts messages and confirms a subscription only for this topic."
				>
					<input
						id={id("topic")}
						name="topicArn"
						required
						defaultValue={topicArn}
						placeholder="arn:aws:sns:us-east-1:123456789012:alerts"
						className={`${inputClass} font-mono text-xs`}
					/>
				</Field>
			)}
			{provider === "resend" && (
				<>
					<Field
						label="API key"
						htmlFor={id("api-key")}
						hint={
							saved
								? "Leave empty to keep the saved key."
								: "The server reads each received email with this key."
						}
					>
						<input
							id={id("api-key")}
							name="apiKey"
							type="password"
							autoComplete="off"
							required={!saved}
							className={inputClass}
						/>
					</Field>
					<Field
						label="Signing secret of the webhook"
						htmlFor={id("signing-secret")}
						hint={
							saved
								? "Leave empty to keep the saved secret."
								: "It starts with whsec_."
						}
					>
						<input
							id={id("signing-secret")}
							name="signingSecret"
							type="password"
							autoComplete="off"
							required={!saved}
							className={inputClass}
						/>
					</Field>
				</>
			)}
		</>
	);
}
