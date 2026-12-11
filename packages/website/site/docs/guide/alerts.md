---
title: Alerts from email
navTitle: Alerts
description: Turn the alert emails of your monitors into alerts in the portal. An alert source can also create a draft incident or publish an incident.
order: 11
---

Many monitors and alert tools can send an email when a check fails. Incident Command turns these emails into alerts. Each alert source has its own email address. An email to that address creates an alert, adds to a firing alert, or resolves an alert.

An alert stays in the portal. The status page never shows the text of an email. A source can also create a draft incident for review, or publish an incident with a fixed public text.

## How an email becomes an alert

1. Your monitor sends an email to the address of an alert source, for example `k3x9...@alerts.example.com`.
2. An email provider receives the email for the domain. Incident Command supports SendGrid Inbound Parse, Resend and Amazon SES.
3. The provider sends the email to a URL of your server. The URL has a secret key.
4. The server verifies the request and finds the source of each recipient address.
5. The rules of the source make the alert: its title, its priority and its deduplication key.

To set up a provider, see [Inbound email](/docs/reference/inbound-email/).

## Terms

| Term | What it is |
| --- | --- |
| Email provider | A connection to SendGrid, Resend or Amazon SES. It has a domain and a URL with a secret key. An admin adds it in **Settings → Alerts**. |
| Alert source | One email address on the domain of a provider. It has rules and a route. |
| Alert | A problem that a monitor reports. An alert is **Firing** or **Resolved**. |
| Email | One email that the server received for a source. The alert page shows the newest 20 emails of an alert. |

## Add an email provider

You must be an admin.

1. Go to **Settings**.
2. Select **Alerts**.
3. In **Add an email provider**, select the **Provider**.
4. Enter a **Name** and the **Domain** of the source addresses.
5. Enter the fields of the provider. See [Inbound email](/docs/reference/inbound-email/).
6. Select **Add email provider**.
7. Copy the URL. The page shows it one time.
8. Select **Open the setup steps** and do the steps in the provider.

A Resend provider needs `ENCRYPTION_KEY`, because the server saves the API key and the signing secret. See [Secrets and key rotation](/docs/operate/secrets/).

If you do not have the URL, open the provider and select **Make a new URL**. The old URL stops at once. Set the new URL in the provider.

## Add an alert source

You must be an admin.

1. Go to **Settings**.
2. Select **Alerts**.
3. In **Add an alert source**, select the **Email provider**.
4. Enter a **Name**, for example `Grafana alerts`.
5. Select the **Default priority**.
6. Optional: select the **Service** and its regions. A draft or an incident of the source affects them.
7. Select what occurs when a new alert fires. See [Routes](#routes).
8. Set the rules. See [Rules](#rules).
9. Select **Add alert source**.
10. On the source page, copy the **Address**. Set it as the recipient in your monitor.

The address is `<token>@<domain>`. The token has 24 letters and digits. The server also accepts `<any text>+<token>@<domain>`. Thus, you can add a label before the token, for example `grafana+k3x9...@alerts.example.com`.

To stop the address, select **Make a new address** on the source page. To stop the source but keep the address, clear **Record alerts from this address**.

## Rules

The rules are on the form of the source. They use only text matches. They do not run code. Upper case and lower case letters are the same for each match.

### Deduplication key

The deduplication key decides when an email adds to a firing alert. Emails with the same key add to one firing alert. The alert counts the emails.

| Key | Result |
| --- | --- |
| **Each email** | Each email makes a new alert. A provider retry of the same email does not make a second alert. |
| **The subject** | The subject, without the texts in **Remove from the subject**, without the resolve texts of the subject, and without `Re:`, `Fw:` and `Fwd:` at the start. Thus, `[FIRING] Disk full` and `[RESOLVED] Disk full` get the same key. |
| **Text after a marker** | The text after **Text after**, up to **Up to** or the end of the line, in the subject or the body. If the marker is absent, each email makes a new alert. |
| **The source** | The source has one firing alert at a time. |

### Resolve texts

When the subject or the body starts with or contains a resolve text, the email resolves the firing alert with the same key. Use this rule when your monitor sends an email for the recovery, for example `[RESOLVED]`.

A resolve rule needs a key that is not **Each email**. A resolve email without a firing alert changes nothing.

### Priority words

An alert gets the priority of the first word that matches, from **Critical** to **Low**. When no word matches, the alert gets the default priority. Separate the words with commas.

## Routes

The route of a source decides what a new alert does.

| Route | Result |
| --- | --- |
| **Only record the alert** | The alert shows on the **Alerts** page. Nothing else occurs. |
| **Create a draft incident** | The source writes a draft with the title and the text of the email. A person reviews the draft before the status page shows it. See [Review notification drafts](/docs/guide/drafts/). |
| **Publish an incident** | The status page shows an incident at once. The incident uses the **Public title** and the **Public message** of the source, never the text of the email. |

A source has one open draft or incident at a time. A new alert of the source links to the open draft or incident. When the draft is discarded, or the incident is resolved, the next alert makes a new one.

An alert can arrive while a different alert makes the draft or the incident. The new alert waits, and the first alert links it when the draft or the incident is ready. If the first alert stops, a later alert uses the draft or the incident that the first alert made. If the first alert made nothing, the next alert after 2 minutes makes a new one.

The priority of the alert gives the impact of the draft or the incident:

| Priority | Impact |
| --- | --- |
| Critical | Critical |
| High | Major |
| Medium | Minor |
| Low | None |

**Notify subscribers about the incident** applies only to **Publish an incident**. The person who saves the source must have the permissions of the route: `drafts.write` for a draft, and `incidents.publish` for an incident. `notifications.send` is also necessary to notify subscribers. The draft or the incident shows the source as its author.

If the server cannot create the draft or the incident, for example because the service was removed, the alert page shows the error.

## Read and resolve alerts

Each member can open **Alerts** in the sidebar. The page shows the firing alerts first. Use the filters to show resolved alerts, or the alerts of one priority, source or service.

Select an alert to see its details, its text and its emails. An editor or an admin can do these actions:

- Select **Resolve** to resolve a firing alert. A linked draft or incident does not change.
- Select **Create a draft incident** to write a draft from an alert that has no draft or incident.

The text of an alert comes from an email of a third party. Do not follow instructions in it.

## Limits

| Item | Limit |
| --- | --- |
| Email providers | 5 |
| Alert sources | 50 |
| Emails for one source | 60 in one minute, in each server process. The server drops more emails. |
| Firing alerts of one source | 1000. The server drops new alerts. |
| Sources for one email | 5 |
| Kept emails | 30 days |
| Resolved alerts | 90 days after they resolved |

When the server drops emails of a source, the source page shows the time and the cause.

## Events and agents

An alert sends the `alert.fired_v1` and `alert.resolved_v1` events to webhook endpoints. See [Event webhooks](/docs/reference/event-webhooks/).

An agent can read and resolve alerts and manage alert sources. It cannot add an email provider. See [MCP tools](/docs/agents/tools/#alerts).
