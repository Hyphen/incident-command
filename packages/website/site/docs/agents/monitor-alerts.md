---
title: Connect a monitor or an alert tool
navTitle: Monitors and alerts
description: Let an uptime monitor, an alert manager or a CI job change a service status. The page gives a shell script that uses the MCP server and an API token.
order: 5
---

Incident Command does not check your services. It shows the status that a person or an agent gives it. To show an outage when your monitor finds one, connect the monitor to the MCP server. This page shows a shell script that an uptime monitor, an alert manager or a CI job can run.

If your monitor can only send email, use an alert source. See [Alerts from email](/docs/guide/alerts/).

The script uses only `curl` 7.76 or later and `jq`. Each call is one HTTP `POST` to `/api/mcp`. The server is stateless, so the script does not open a session first.

## Select what the monitor can do

Give the monitor the smallest set of permissions that it needs. Three levels are possible:

| Level         | Permissions                                                   | Result of an alert                                                                                               |
| ------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Status only   | `status.read`, `services.set_status`                          | The service status changes on the status page and in the uptime history. The server makes no incident and sends no notification. |
| Status, draft | The status permissions and `drafts.write`                     | The status changes. The script also writes an incident draft. A person approves it, and subscribers then get a notification. |
| Publish       | `status.read` and `incidents.publish`                         | The script declares a public incident at once. Add `notifications.send` only if the alert must notify subscribers.  |

We recommend the status and draft level. A false alarm then changes only a status, which the next "up" call clears. No subscriber gets a message until a person approves the draft.

The publish level puts the text of the script on the public page with no review. Use it only for alerts that you trust. See [Agent permissions](/docs/agents/permissions/).

## Create the agent and the token

1. In the portal, open **Agents** and select **New agent**.
2. Enter a name, for example `Uptime monitor`.
3. Select the permissions of the level that you chose. The form selects `status.read`, `drafts.read` and `drafts.write` first. Add `services.set_status`. The script does not use `drafts.read`, so you can clear it.
4. Select **Create agent**.
5. On the agent page, go to **Credentials** and select **Create token**.
6. Copy the token. The page shows it one time.

Keep the token in the secret store of the monitor. See [API tokens](/docs/agents/connect/#api-tokens).

## Find the service id

The script needs the id of each service, for example `svc_4f2k...`. Call `list_services` to get the ids:

```bash
curl -s https://status.example.com/api/mcp \
  -H "Authorization: Bearer $IC_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_services","arguments":{}}}' \
  | jq -r '.result.content[0].text | fromjson | .[] | "\(.id)  \(.name)"'
```

## The script

Save this script as `status-alert.sh` on the host that runs the monitor. Make it executable with `chmod +x status-alert.sh`.

```bash
#!/usr/bin/env bash
# Usage: status-alert.sh down|up <service-id> [message]
set -euo pipefail

: "${IC_URL:?Set IC_URL, for example https://status.example.com}"
: "${IC_TOKEN:?Set IC_TOKEN to the API token of the agent}"

# mcp <tool> <arguments as JSON>: calls one tool and prints its result.
mcp() {
  local body response
  body=$(jq -n --arg name "$1" --argjson args "$2" \
    '{jsonrpc: "2.0", id: 1, method: "tools/call",
      params: {name: $name, arguments: $args}}')
  response=$(curl -sS --fail-with-body "$IC_URL/api/mcp" \
    -H "Authorization: Bearer $IC_TOKEN" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -d "$body")
  if [ "$(jq -r '.result.isError // false' <<<"$response")" = "true" ]; then
    jq -r '.result.content[0].text' <<<"$response" >&2
    return 1
  fi
  jq '.result.content[0].text | fromjson' <<<"$response"
}

state=${1:-} service=${2:-}
message=${3:-"Our monitor reports errors. We are investigating."}

case "$state" in
  down)
    mcp set_service_status \
      "$(jq -n --arg id "$service" '{id: $id, status: "major_outage"}')" >/dev/null
    request_id=${IC_REQUEST_ID:-$(uuidgen 2>/dev/null || cat /proc/sys/kernel/random/uuid)}
    mcp draft_notification \
      "$(jq -n --arg id "$service" --arg msg "$message" --arg req "$request_id" \
        '{requestId: $req, title: "Service disruption", message: $msg,
          impact: "major", serviceStatus: "major_outage", serviceIds: [$id]}')" \
      | jq -r '.reviewUrl'
    ;;
  up)
    mcp set_service_status \
      "$(jq -n --arg id "$service" '{id: $id, status: "operational"}')" >/dev/null
    ;;
  *)
    echo "Usage: $0 down|up <service-id> [message]" >&2
    exit 2
    ;;
esac
```

The script reads two environment variables:

- `IC_URL`: the URL of your status page, for example `https://status.example.com`.
- `IC_TOKEN`: the API token of the agent.

Configure the monitor to run the script:

- When a check fails, run `status-alert.sh down <service-id>`. The script sets the service to `major_outage` and writes a draft. It prints the review link of the draft.
- When the check passes again, run `status-alert.sh up <service-id>`. The script sets the service to `operational`.

Send the review link to the person on call, for example in the alert message. That person opens the link, changes the text if necessary, and selects **Approve and send**. See [Review notification drafts](/docs/guide/drafts/).

If your status page has regions, the draft needs `serviceRegions`. Add `serviceRegions: [{serviceId: $id, regionIds: [...]}]` with the ids from `list_regions`. Without it, the draft call fails with a `bad_request` error, after the status change. See [Agent workflows](/docs/agents/workflows/).

## Repeated alerts

A monitor often sends the same alert more than one time.

- `set_service_status` with the current status changes nothing. Thus a repeated "down" or "up" call is safe.
- Each `draft_notification` call writes a new draft. To get the first draft again, send the same UUID in `requestId`. Set `IC_REQUEST_ID` to one UUID for each alert, for example the alert id of the monitor if it is a UUID.

## How the status and the incident work together

- The status from the script stays until a different change replaces it.
- When a person approves the draft, the incident sets the status of its services. The script sends `serviceStatus`, thus the services stay at `major_outage`. Without `serviceStatus`, the status comes from the impact, and `major` gives `partial_outage`.
- If the service is up before a person approves the draft, discard the draft. An approval after the "up" call changes the service status again.
- When a person resolves the incident, its services become `operational`. A different open incident keeps the status of its services.
- An "up" call sets the service to `operational` even when an incident is open. Resolve the incident in the portal when the problem stops.

[How incidents change the service status](/docs/guide/incidents/#how-incidents-change-the-service-status) gives the full rules.

## Publish an incident directly

With `incidents.publish`, the script can declare and resolve an incident without a person. In the "down" branch, replace the `set_service_status` and `draft_notification` calls with `create_incident`:

```bash
incident=$(mcp create_incident \
  "$(jq -n --arg id "$service" --arg msg "$message" \
    '{title: "Service disruption", message: $msg, impact: "major",
      serviceStatus: "major_outage", serviceIds: [$id], notify: false}')" | jq -r '.id')
```

Keep the incident id, for example in a file. In the "up" branch, replace the `set_service_status` call. Resolve the incident:

```bash
mcp resolve_incident \
  "$(jq -n --arg id "$incident" '{id: $id, message: "The service is back to normal.", notify: false}')"
```

Obey these rules:

- `create_incident` writes a new incident at each call. Before you declare one, call `list_incidents` with `{"kind": "incident", "open": true}`. Do not declare a second incident for the same alert.
- Without `notifications.send`, pass `notify: false`. Otherwise the call fails with a `forbidden` error. With `notifications.send`, remove `notify: false` to notify subscribers.
- If your status page has regions, add `serviceRegions` as in the draft call.
- The incident sets the status of its services. You do not need `set_service_status` in this mode.

## Responses and errors

- A tool result is JSON in `result.content[0].text`. The script reads it with `jq '... | fromjson'`.
- A tool error comes back with HTTP `200` and `result.isError: true`. The text starts with a code, for example `not_found: Service "svc_123" was not found`. See [Results and errors](/docs/agents/tools/#results-and-errors).
- A tool that the agent cannot use returns a `forbidden` error. The error names the permission that the agent does not have.
- A request with no token, a wrong token or a revoked token gets HTTP `401`. The script then stops with an error from `curl`.
- A request without both `application/json` and `text/event-stream` in `Accept` gets HTTP `406`.

The **Agents** page shows each change that the script makes, and each failed call. See [Activity log](/docs/agents/permissions/#activity-log).
