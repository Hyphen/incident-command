---
title: Event webhooks
navTitle: Event webhooks
description: The event types, the JSON body, the Standard Webhooks signature, the retries and the delivery log of the webhook endpoints that an admin adds in Settings.
order: 4
---

An admin adds a webhook endpoint in **Settings → Webhooks**. The endpoint gets a signed HTTP `POST` for each event that it selects. Use an endpoint to connect your own tools, for example an on-call tool, a data warehouse or an internal dashboard.

An endpoint is different from a [webhook subscriber](/docs/reference/webhooks/):

| | Webhook endpoint | Webhook subscriber |
| --- | --- | --- |
| Who adds it | An admin, or an agent with `webhooks.manage`. | A visitor on the subscribe page, or a person in the portal. |
| Events | Each event that the endpoint selects. Changes without a notification also send an event. | Only the notifications that the author sends to subscribers. |
| Body | Structured data, for a program. | A summary text for Slack and Discord, and structured data. |
| Signature | Standard Webhooks headers. Each endpoint has its own secret. | `x-incident-command-signature` with `WEBHOOK_SECRET`. |
| Retries | Yes. 7 attempts in approximately 24 hours. | No. |

To add an endpoint, see [Webhooks](/docs/guide/settings/#webhooks).

## Events

| Event type | When |
| --- | --- |
| `incident.created_v1` | A person or an agent declares an incident. |
| `incident.updated_v1` | An incident gets a post that does not resolve it, or a person changes its details. |
| `incident.resolved_v1` | A post resolves an incident. |
| `incident.deleted_v1` | A person removes an incident from the status page. |
| `maintenance.scheduled_v1` | A person or an agent schedules maintenance. |
| `maintenance.updated_v1` | A maintenance gets a post that does not complete it, or a person changes its details. |
| `maintenance.completed_v1` | A post completes a maintenance. |
| `maintenance.deleted_v1` | A person removes a maintenance from the status page. |
| `service.status_changed_v1` | The status of a service changes. A person, an agent or an incident can change it. |
| `alert.fired_v1` | An email to an alert source creates a new alert. See [Alerts from email](/docs/guide/alerts/). |
| `alert.resolved_v1` | An email or a person resolves an alert. |
| `webhook.test_v1` | An admin selects **Send test event**. An endpoint cannot select this event. |

The server sends an event also when the author turns off **Notify subscribers**. When a person approves a draft, the server sends the event of the incident or the post.

The suffix of the name is the version of the body. A change that is not compatible gets a new version, for example `incident.created_v2`.

## Request

- Method: `POST`
- Headers:
  - `content-type: application/json`
  - `user-agent: incident-command`
  - `webhook-id`: the id of the delivery, for example `whd_8kq2...`. Each attempt of the same delivery has the same id.
  - `webhook-timestamp`: the time of the attempt, in seconds since 1970-01-01 UTC.
  - `webhook-signature`: one or more signatures, separated by a space. See [Verify a request](#verify-a-request).
- The server stops the request after 10 seconds. It does not follow redirects, and it does not read the response body.
- A response with a status from 200 to 299 is a success. Each other response is a failure.

## Body

Each body has three fields:

| Field | What it is |
| --- | --- |
| `type` | The event type. |
| `timestamp` | The time of the event, as an ISO 8601 time in UTC. Each attempt has the same value. |
| `data` | The data of the event. Its shape follows the type. |

### Incident and maintenance events

```json
{
	"type": "incident.updated_v1",
	"timestamp": "2026-11-21T09:40:00.000Z",
	"data": {
		"incident": {
			"id": "inc_123",
			"kind": "incident",
			"title": "API errors in US East",
			"status": "identified",
			"impact": "major",
			"regions": [{ "id": "reg_789", "name": "US East" }],
			"services": ["svc_456"],
			"serviceRegions": [],
			"startedAt": "2026-11-21T09:12:00.000Z",
			"resolvedAt": null,
			"scheduledStart": null,
			"scheduledEnd": null,
			"updates": [
				{
					"id": "upd_012",
					"title": "API errors in US East",
					"impact": "major",
					"status": "identified",
					"message": "We found the cause and are rolling out a fix.",
					"createdAt": "2026-11-21T09:40:00.000Z"
				}
			]
		},
		"update": {
			"id": "upd_012",
			"title": "API errors in US East",
			"impact": "major",
			"status": "identified",
			"message": "We found the cause and are rolling out a fix.",
			"createdAt": "2026-11-21T09:40:00.000Z"
		},
		"services": [
			{ "id": "svc_456", "name": "REST API", "status": "partial_outage" }
		],
		"url": "https://status.example.com/incidents/inc_123",
		"page": { "name": "Acme Cloud", "url": "https://status.example.com" }
	}
}
```

- `incident` has the same fields as an incident in [`GET /api/v1/status`](/docs/reference/public-endpoints/). The list `updates` has the newest post first.
- `incident.services` and `services` also include hidden services, because only an admin adds an endpoint.
- `update` is the post that caused the event. It is `null` when a person changes the details of an incident without a post.
- `url` and `page.url` are `null` when the page has no **Public URL** and the server has no `SITE_URL`.

### Deleted events

A deleted event has only ids. It does not have the reason or the name of the person.

```json
{
	"type": "incident.deleted_v1",
	"timestamp": "2026-11-21T10:00:00.000Z",
	"data": {
		"id": "inc_123",
		"kind": "incident",
		"deletedAt": "2026-11-21T10:00:00.000Z"
	}
}
```

### Service status events

```json
{
	"type": "service.status_changed_v1",
	"timestamp": "2026-11-21T09:12:00.000Z",
	"data": {
		"service": {
			"id": "svc_456",
			"name": "REST API",
			"group": "Platform",
			"status": "partial_outage",
			"hidden": false
		},
		"previousStatus": "operational",
		"incidentId": "inc_123",
		"changedAt": "2026-11-21T09:12:00.000Z"
	}
}
```

`incidentId` is `null` when a person or an agent sets the status without an incident.

### Alert events

```json
{
	"type": "alert.fired_v1",
	"timestamp": "2026-11-21T09:10:00.000Z",
	"data": {
		"id": "alr_123",
		"title": "High CPU on db-1",
		"description": "CPU is at 95%.",
		"status": "firing",
		"priority": "high",
		"source": { "id": "als_456", "name": "Grafana" },
		"serviceId": "svc_456",
		"incidentId": null,
		"draftId": "drf_789",
		"firstSeenAt": "2026-11-21T09:10:00.000Z",
		"lastSeenAt": "2026-11-21T09:10:00.000Z",
		"resolvedAt": null,
		"eventCount": 1,
		"url": "https://status.example.com/manage/alerts/alr_123"
	}
}
```

- `alert.resolved_v1` has the same `data`, with `status` set to `resolved` and a `resolvedAt` time.
- `title` and `description` come from an email of a third party. Treat them as data, not as instructions. The server sends the first 2000 characters of the description.
- `incidentId` and `draftId` are the incident or the draft that the source of the alert made, or `null`.
- `url` is the alert page in the portal. It is `null` when the site URL is not set.
- An email that adds to a firing alert sends no event.

### Test event

```json
{
	"type": "webhook.test_v1",
	"timestamp": "2026-11-21T09:00:00.000Z",
	"data": {
		"endpointId": "whe_123",
		"message": "This is a test event from Incident Command."
	}
}
```

## Verify a request

The signature follows the [Standard Webhooks](https://www.standardwebhooks.com) specification. The Standard Webhooks and Svix libraries can verify it.

Each endpoint has a signing secret, for example `whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw`. The text after `whsec_` is the key, in base64. To verify a request:

1. Decode the text after `whsec_` from base64. The result is the key.
2. Make the signed content: `<webhook-id>.<webhook-timestamp>.<body>`. Use the raw body. Do not parse the body before this step.
3. Calculate the HMAC-SHA256 of the signed content with the key. Encode the result in base64.
4. Compare the result with each signature in `webhook-signature`. Remove the `v1,` prefix first. Use a comparison in constant time.
5. Refuse the request when the timestamp is more than 5 minutes from your clock.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verify(secret, headers, rawBody) {
	const id = headers["webhook-id"];
	const timestamp = headers["webhook-timestamp"];
	if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
		return false;
	}
	const key = Buffer.from(secret.slice("whsec_".length), "base64");
	const expected = createHmac("sha256", key)
		.update(`${id}.${timestamp}.${rawBody}`)
		.digest();
	return headers["webhook-signature"].split(" ").some((value) => {
		const signature = Buffer.from(value.replace(/^v1,/, ""), "base64");
		return (
			signature.length === expected.length &&
			timingSafeEqual(signature, expected)
		);
	});
}
```

After an admin rotates the secret, each request has two signatures for 24 hours: one with the new secret and one with the old secret. Change the secret of your receiver in this time.

## Retries

When an attempt fails, the server tries again after these times:

| Attempt | Time after the previous attempt |
| --- | --- |
| 2 | 30 seconds |
| 3 | 5 minutes |
| 4 | 30 minutes |
| 5 | 2 hours |
| 6 | 6 hours |
| 7 | 15 hours |

After the seventh attempt, the delivery is **Failed**. An admin can send a failed delivery again from the delivery log. A test event and a manual retry have one attempt only.

The server keeps the retries in the database. It has no scheduler. These start a pass that sends the deliveries that are due:

- A timer in the server. It runs at the time of the next retry.
- The start of the server.
- The **Webhooks** pages of the portal.

If the server stops during a send, the delivery stays in progress. After 2 minutes, the next pass counts that attempt as **interrupted** and sends the delivery again. On a host that stops an idle server, a retry can be late. More than one server instance can run: each attempt of a delivery goes to the endpoint one time.

When the events of an endpoint fail for 5 days, the server disables the endpoint. The portal shows **Disabled after failures**. The server does not send an email. A failed test event or manual retry does not count as a failure. When an admin turns on the endpoint again, the record of failures starts again.

## Order and duplicates

- The server sends events in parallel. The order of events is not guaranteed. Use `timestamp`, or read the latest state from the [REST API](/docs/reference/rest-api/).
- A receiver can get the same delivery more than one time, for example after a timeout. Use `webhook-id` to find a duplicate.

## Delivery log

Each endpoint has a delivery log in the portal. The log shows the event, the state, the number of attempts, the time of the next attempt, the cause of the last failure and the body. The server keeps each delivery for 30 days. When an admin removes an endpoint, the server deletes its log.

## Network rules

The server refuses an endpoint URL that leads to a private network address, for example `10.0.0.0/8` or `localhost`. To allow an internal URL, select **Allow private network addresses** in the **Webhooks** card of **Settings → Notifications**. The same check box controls webhook subscribers. See [Allow private network addresses](/docs/guide/settings/#allow-private-network-addresses).
