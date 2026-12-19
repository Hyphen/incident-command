---
title: REST API
navTitle: REST API
description: Read the status in JSON, and list, add and change subscribers with the Incident Command REST API. The page includes curl examples and a status badge.
order: 5
---

This page tells how to use the REST API of an Incident Command server. The [API reference](/api/) gives each schema in full. Each server also serves the same OpenAPI document at `/api/v1/openapi.json`.

## What the API does

The REST API has four operations on three paths:

| Method  | Path                       | Access                              | What it does                                      |
| ------- | -------------------------- | ----------------------------------- | ------------------------------------------------- |
| `GET`   | `/api/v1/status`           | Public                              | Returns the status page in JSON.                  |
| `GET`   | `/api/v1/subscribers`      | Bearer token, `subscribers.read`    | Lists the subscribers, the newest first.          |
| `POST`  | `/api/v1/subscribers`      | Bearer token, `subscribers.manage`  | Adds a confirmed subscriber.                      |
| `PATCH` | `/api/v1/subscribers/{id}` | Bearer token, `subscribers.manage`  | Sets the services that notify one subscriber.     |

The OpenAPI document is at `GET /api/v1/openapi.json`. It is public, and its server URL is the address of your server.

The REST API cannot change incidents, maintenance or services. An agent does those changes through the MCP server. Read [MCP tools](/docs/agents/tools/).

## Authentication

The status endpoint and the OpenAPI document need no credentials. The subscriber endpoints need a bearer token in the `Authorization` header:

```
Authorization: Bearer icmd_…
```

The token is one of these:

- An API token of an agent. It starts with `icmd_`. An admin makes it on the agent page in the portal. Read [API tokens](/docs/agents/connect/#api-tokens).
- An OAuth access token of an agent. Read [Connect with OAuth](/docs/agents/connect/#connect-with-oauth).

The agent must have the permission that the operation names. A new agent does not have the subscriber permissions. An admin gives them on the agent page. Read [Agent permissions](/docs/agents/permissions/).

## Get the status

```bash
curl https://status.example.com/api/v1/status
```

The response has these fields:

| Field                    | Content                                                                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `page`                   | The `name` of the page, and its `url` (the **Public URL** setting, else `SITE_URL`, or `null`).                                                |
| `region`                 | The region of the response, or `null` for the Overview.                                                                       |
| `regions`                | All regions, each with an `id` and a `name`.                                                                                  |
| `status.indicator`       | The worst service status on this view: `operational`, `under_maintenance`, `degraded_performance`, `partial_outage` or `major_outage`. |
| `status.description`     | The text of the status banner, for example "We're fully operational".                                                         |
| `services`               | Each service with its `id`, `name`, `description`, `group`, `status` and `uptime`. `uptime` is from 0 to 1, or `null`.        |
| `incidents`              | The incidents that are not resolved. Each incident has its posts in `updates`, the newest first.                             |
| `maintenance.active`     | The maintenance in progress.                                                                                                  |
| `maintenance.upcoming`   | The scheduled maintenance.                                                                                                    |
| `generatedAt`            | The time of the response, in ISO 8601 format.                                                                                 |

To get the view of one region, add `?region=` with the region id:

```bash
curl "https://status.example.com/api/v1/status?region=reg_123"
```

An unknown region id returns `404` with this body:

```json
{ "error": "That region was not found." }
```

The status endpoint sends these headers:

- `access-control-allow-origin: *`. A page on a different site can call it from the browser.
- `cache-control: public, max-age=15, stale-while-revalidate=60`. A browser or a CDN can keep the response for 15 seconds.

## List the subscribers

```bash
curl https://status.example.com/api/v1/subscribers \
  -H "Authorization: Bearer $INCIDENT_COMMAND_TOKEN"
```

The response has a `subscribers` list. Each subscriber has an `id`, a `type` (`email`, `sms` or `webhook`), a `target`, `confirmed`, `createdAt`, and `confirmedAt` for a confirmed subscriber. A subscriber with a service choice also has `serviceIds`. The response has no tokens.

## Add a subscriber

```bash
curl https://status.example.com/api/v1/subscribers \
  -H "Authorization: Bearer $INCIDENT_COMMAND_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type":"email","target":"ops@example.com","serviceIds":["svc_123"]}'
```

The body has these fields:

| Field        | Required | Value                                                                                                                       |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `type`       | Yes      | `email`, `sms` or `webhook`.                                                                                                |
| `target`     | Yes      | An email address, a phone number in E.164 format (for example `+15551234567`), or an `http://` or `https://` webhook URL. |
| `serviceIds` | No       | The ids of the services that send a notification. Give each id one time. Without this field, all services send one.        |

The server adds the subscriber as confirmed. The subscriber gets no confirmation message. Get the consent of the person before you add them.

The server does not look for an existing subscriber with the same target. A second request adds a second subscriber, and the target then gets each notification two times. List the subscribers first.

The response is `201` with the new subscriber in a `subscriber` field. The response shows `subscriber.token` one time. The token is the secret in the links of the subscriber (confirm, services and unsubscribe). Keep it secret.

## Change the services of a subscriber

```bash
curl -X PATCH https://status.example.com/api/v1/subscribers/sub_123 \
  -H "Authorization: Bearer $INCIDENT_COMMAND_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"serviceIds":["svc_123","svc_456"]}'
```

The new list replaces the old list. An empty list clears the choice, and all services then send a notification. The response has the subscriber in a `subscriber` field, without its token.

## Errors

The subscriber endpoints return an error in this format:

```json
{ "error": { "code": "forbidden", "message": "This agent does not have the permission \"Read subscribers\" (subscribers.read)." } }
```

| Status | `code`           | Cause                                                                                    |
| ------ | ---------------- | ---------------------------------------------------------------------------------------- |
| `400`  | `bad_request`    | The body is not JSON ("Send a JSON body"), a field is not valid, or a service id does not exist. The message names the field or the service. |
| `401`  | `unauthorized`   | The request has no bearer token, or the token is not valid ("Authentication required").  |
| `403`  | `forbidden`      | The agent does not have the permission.                                                  |
| `404`  | `not_found`      | The subscriber does not exist.                                                           |
| `503`  | `unavailable`    | The database is not available.                                                           |
| `500`  | `internal_error` | An unexpected error. The server writes the cause to its log.                             |

The status endpoint uses a different format for its `404`. See [Get the status](#get-the-status).

The subscriber endpoints do not send CORS headers. A web page on a different site cannot call them. Call them from a server or a script, and keep the token on that server.

## Show the status on your site

The status endpoint allows calls from all origins. Thus a page on your main site can show the current status. This example writes the banner text into an element:

```html
<span id="status">Loading the status…</span>
<script>
  fetch("https://status.example.com/api/v1/status")
    .then((response) => response.json())
    .then((data) => {
      const element = document.getElementById("status");
      element.textContent = data.status.description;
      element.dataset.indicator = data.status.indicator;
    });
</script>
```

Use `data-indicator` in your CSS to set a color for each status.

### A status badge

[Shields.io](https://shields.io/badges/dynamic-json-badge) can make a badge from a JSON value. Put the URL of your status endpoint in the `url` parameter, and encode it:

```
https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fstatus.example.com%2Fapi%2Fv1%2Fstatus&query=%24.status.description&label=status
```

Shields.io keeps a copy of the result for some time. Thus the badge is not live, and it can show an old status. Use the `fetch` example when the status must be current.

## Related pages

- [API reference](/api/): the full OpenAPI document.
- [Public endpoints](/docs/reference/public-endpoints/): the RSS feed, the Markdown pages and the health check.
- [Subscribers](/docs/guide/subscribers/): manage subscribers in the portal.
