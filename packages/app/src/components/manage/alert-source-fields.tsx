import {
	ALERT_PRIORITY_LABELS,
	ALERT_ROUTE_TEXT,
} from "@/lib/domain/alert-text";
import {
	ALERT_PRIORITIES,
	ALERT_ROUTES,
	type AlertRules,
	type AlertSource,
	type Region,
	type Service,
} from "@/lib/domain/types";
import { Checkbox, Field, inputClass, Select } from "./ui";

const DEDUP_MODES = [
	{ value: "message", label: "Each email (a new alert for each email)" },
	{ value: "subject", label: "The subject" },
	{ value: "extract", label: "Text after a marker" },
	{ value: "source", label: "The source (one firing alert at a time)" },
] as const;

const FIELDS = [
	{ value: "subject", label: "Subject" },
	{ value: "text", label: "Body" },
] as const;

/**
 * True when the form can show the priority rules: one field for all rules,
 * and at most one rule for each priority, from critical to low. An agent can
 * save other rules. Then the form keeps them as they are.
 */
export function priorityRulesFit(rules: AlertRules["priority"]): boolean {
	const field = rules[0]?.field;
	let last = -1;
	return rules.every((rule) => {
		const index = ALERT_PRIORITIES.indexOf(rule.priority);
		const fits = rule.field === field && index > last;
		last = index;
		return fits;
	});
}

/**
 * The fields of an alert source: the name, the priority, the service, the
 * route and the rules. The same form adds and changes a source.
 */
export function AlertSourceFields({
	idPrefix,
	source,
	services,
	regions,
}: {
	idPrefix: string;
	source?: Pick<
		AlertSource,
		| "name"
		| "defaultPriority"
		| "serviceId"
		| "regionIds"
		| "route"
		| "publicTitle"
		| "publicMessage"
		| "notifySubscribers"
		| "rules"
	>;
	services: readonly Service[];
	regions: readonly Region[];
}) {
	const rules: AlertRules = source?.rules ?? {
		dedup: { mode: "message" },
		strip: [],
		priority: [],
	};
	const dedup = rules.dedup;
	const priorityFits = priorityRulesFit(rules.priority);
	const id = (name: string) => `${idPrefix}-${name}`;
	const priorityWords = (priority: string) =>
		rules.priority
			.filter((rule) => rule.priority === priority)
			.flatMap((rule) => rule.contains)
			.join(", ");
	return (
		<>
			<Field label="Name" htmlFor={id("name")}>
				<input
					id={id("name")}
					name="name"
					required
					maxLength={80}
					defaultValue={source?.name}
					placeholder="Grafana alerts"
					className={inputClass}
				/>
			</Field>
			<div className="grid gap-4 sm:grid-cols-2">
				<Field
					label="Default priority"
					htmlFor={id("priority")}
					hint="An alert gets this priority when no priority word matches."
				>
					<Select
						id={id("priority")}
						name="defaultPriority"
						defaultValue={source?.defaultPriority ?? "high"}
					>
						{ALERT_PRIORITIES.map((priority) => (
							<option key={priority} value={priority}>
								{ALERT_PRIORITY_LABELS[priority]}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Service" htmlFor={id("service")}>
					<Select
						id={id("service")}
						name="serviceId"
						defaultValue={source?.serviceId ?? ""}
					>
						<option value="">No service</option>
						{services.map((service) => (
							<option key={service.id} value={service.id}>
								{service.name}
							</option>
						))}
					</Select>
				</Field>
			</div>
			{regions.length > 0 && (
				<fieldset className="space-y-2">
					<legend className="text-sm font-medium">
						Regions of the service
					</legend>
					{regions.map((region) => (
						<label key={region.id} className="flex items-center gap-2 text-sm">
							<input
								type="checkbox"
								name="regionIds"
								value={region.id}
								defaultChecked={source?.regionIds?.includes(region.id)}
								className="size-4 accent-brand"
							/>
							{region.name}
						</label>
					))}
				</fieldset>
			)}
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">When a new alert fires</legend>
				{ALERT_ROUTES.map((route) => (
					<label key={route} className="flex items-start gap-2 text-sm">
						<input
							type="radio"
							name="route"
							value={route}
							defaultChecked={(source?.route ?? "none") === route}
							className="mt-0.5 size-4 accent-brand"
						/>
						<span>
							<span className="font-medium">
								{ALERT_ROUTE_TEXT[route].label}
							</span>
							<span className="block text-xs text-muted">
								{ALERT_ROUTE_TEXT[route].description}
							</span>
						</span>
					</label>
				))}
			</fieldset>
			<Field
				label="Public title of the incident"
				htmlFor={id("public-title")}
				hint="Only for “Publish an incident”. The status page never shows the text of the email."
			>
				<input
					id={id("public-title")}
					name="publicTitle"
					maxLength={200}
					defaultValue={source?.publicTitle ?? ""}
					placeholder="We are examining a problem"
					className={inputClass}
				/>
			</Field>
			<Field
				label="Public message of the incident"
				htmlFor={id("public-message")}
			>
				<textarea
					id={id("public-message")}
					name="publicMessage"
					rows={3}
					maxLength={5000}
					defaultValue={source?.publicMessage ?? ""}
					className={inputClass}
				/>
			</Field>
			<Checkbox
				name="notifySubscribers"
				label="Notify subscribers about the incident"
				defaultChecked={source?.notifySubscribers}
			/>
			<fieldset className="space-y-4 rounded-lg border border-border p-4">
				<legend className="px-1 text-sm font-medium">Rules</legend>
				<Field
					label="Deduplication key"
					htmlFor={id("dedup")}
					hint="Emails with the same key add to one firing alert."
				>
					<Select id={id("dedup")} name="dedupMode" defaultValue={dedup.mode}>
						{DEDUP_MODES.map((mode) => (
							<option key={mode.value} value={mode.value}>
								{mode.label}
							</option>
						))}
					</Select>
				</Field>
				<div className="grid gap-4 sm:grid-cols-3">
					<Field label="Marker in" htmlFor={id("dedup-field")}>
						<Select
							id={id("dedup-field")}
							name="dedupField"
							defaultValue={dedup.mode === "extract" ? dedup.field : "subject"}
						>
							{FIELDS.map((field) => (
								<option key={field.value} value={field.value}>
									{field.label}
								</option>
							))}
						</Select>
					</Field>
					<Field label="Text after" htmlFor={id("dedup-after")}>
						<input
							id={id("dedup-after")}
							name="dedupAfter"
							maxLength={100}
							defaultValue={dedup.mode === "extract" ? dedup.after : ""}
							placeholder="Alert:"
							className={inputClass}
						/>
					</Field>
					<Field label="Up to" htmlFor={id("dedup-until")}>
						<input
							id={id("dedup-until")}
							name="dedupUntil"
							maxLength={100}
							defaultValue={dedup.mode === "extract" ? (dedup.until ?? "") : ""}
							className={inputClass}
						/>
					</Field>
				</div>
				<Field
					label="Remove from the subject"
					htmlFor={id("strip")}
					hint="One text on each line. The server removes it before it makes the subject key."
				>
					<textarea
						id={id("strip")}
						name="strip"
						rows={2}
						defaultValue={rules.strip.join("\n")}
						placeholder="[FIRING:1]"
						className={inputClass}
					/>
				</Field>
				<div className="grid gap-4 sm:grid-cols-3">
					<Field label="Resolve when the" htmlFor={id("resolve-field")}>
						<Select
							id={id("resolve-field")}
							name="resolveField"
							defaultValue={rules.resolve?.field ?? "subject"}
						>
							{FIELDS.map((field) => (
								<option key={field.value} value={field.value}>
									{field.label}
								</option>
							))}
						</Select>
					</Field>
					<Field label="Match" htmlFor={id("resolve-match")}>
						<Select
							id={id("resolve-match")}
							name="resolveMatch"
							defaultValue={rules.resolve?.match ?? "starts_with"}
						>
							<option value="starts_with">starts with</option>
							<option value="contains">contains</option>
						</Select>
					</Field>
					<Field
						label="Resolve texts"
						htmlFor={id("resolve-values")}
						hint="One text on each line. Empty: a person resolves each alert."
					>
						<textarea
							id={id("resolve-values")}
							name="resolveValues"
							rows={2}
							defaultValue={rules.resolve?.values.join("\n") ?? ""}
							placeholder="[RESOLVED]"
							className={inputClass}
						/>
					</Field>
				</div>
				{!priorityFits && (
					<p className="text-sm text-muted">
						An agent set priority rules that this form cannot show. The form
						keeps them.
						<input
							type="hidden"
							name="priorityRules"
							value={JSON.stringify(rules.priority)}
						/>
					</p>
				)}
				<fieldset hidden={!priorityFits} className="space-y-4">
					<Field
						label="Look for priority words in"
						htmlFor={id("priority-field")}
					>
						<Select
							id={id("priority-field")}
							name="priorityField"
							defaultValue={rules.priority[0]?.field ?? "subject"}
						>
							{FIELDS.map((field) => (
								<option key={field.value} value={field.value}>
									{field.label}
								</option>
							))}
						</Select>
					</Field>
					<div className="grid gap-4 sm:grid-cols-2">
						{ALERT_PRIORITIES.map((priority) => (
							<Field
								key={priority}
								label={`${ALERT_PRIORITY_LABELS[priority]} priority words`}
								htmlFor={id(`priority-${priority}`)}
								hint="Separate words with commas."
							>
								<input
									id={id(`priority-${priority}`)}
									name={`priority_${priority}`}
									defaultValue={priorityWords(priority)}
									className={inputClass}
								/>
							</Field>
						))}
					</div>
				</fieldset>
			</fieldset>
		</>
	);
}
