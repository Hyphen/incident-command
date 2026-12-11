---
title: Troubleshooting
navTitle: Troubleshooting
description: Find the cause of a problem with an Incident Command server from the symptom or the error message, and fix it.
order: 20
---

This page lists problems that operators and members report, with the cause and the fix of each problem. Search this page for the error message that you see. The messages on this page are the same as the messages that the server shows.

## The server does not start

**Symptom:** each page shows an error. `GET /healthz` returns `503` with `"status":"unavailable"` and an `error` field.

**Cause:** the server cannot read its configuration, or it cannot connect to the database at startup. The `error` field gives the reason.

**Fix:** read the `error` field, and correct the setting that it names. These are the frequent messages:

| Message                                                                         | Cause                                                                                           | Fix                                                                                                                                 |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid configuration: ENCRYPTION_KEY: Use at least 32 characters, …` or `ENCRYPTION_KEY_PREVIOUS.0: …` | `ENCRYPTION_KEY` or a key in `ENCRYPTION_KEY_PREVIOUS` has fewer than 32 characters.            | Make a key with `openssl rand -base64 32`. Read [Encryption key](/docs/operate/secrets/#encryption-key).                              |
| `Unsupported DATABASE_URI scheme. Use postgres://, mongodb:// or memory://`     | `DATABASE_URI` starts with a different scheme.                                                  | Use `postgres://`, `postgresql://`, `mongodb://`, `mongodb+srv://` or `memory://`. Read [Databases](/docs/operate/databases/).        |
| `Invalid configuration: SITE_URL: …`                                            | `SITE_URL` is not a full URL.                                                                   | Write the scheme and the host, for example `https://status.example.com`.                                                            |
| `Invalid configuration: CACHE_TTL: Invalid duration "…"`                        | A duration setting (`CACHE_TTL`, `SESSION_CACHE_TTL` or `SESSION_TTL`) has a value that is not valid. | Use a value such as `30s`, `5m` or `7d`.                                                                                       |
| `Invalid configuration: STORE: …` or `EMAIL_PROVIDER: …`                        | The value is not in the list of permitted values.                                               | Read [Environment variables](/docs/reference/environment-variables/) for the permitted values.                                      |

When the database is not available at startup, the server tries to start again on the next request. You do not have to restart it. When the database goes offline after startup, `/healthz` returns `200` with `"status":"degraded"`. Read [Health check](/docs/operate/scaling/#health-check).

## The data is gone after a restart

**Symptom:** the services, the incidents and the members are gone after the server restarts or after a deploy. The setup page asks for a first admin again.

**Cause:** the server uses the in-memory store. The server uses this store when `DATABASE_URI` is not set or starts with `memory://`. The data in memory goes away when the server stops.

**Fix:** set `DATABASE_URI` to a PostgreSQL or MongoDB database. Read [Databases](/docs/operate/databases/). Do not run more than one instance on the in-memory store, because each instance then has its own data.

## The setup page refuses the setup token

**Symptom:** `/manage/setup` shows "Invalid setup token".

**Cause:** the value in the **Setup token** field is not the same as the `SETUP_TOKEN` value of the server.

**Fix:**

1. Find the `SETUP_TOKEN` value in the settings of your platform.
2. Type the value again. The value is case-sensitive.
3. If you changed `SETUP_TOKEN`, restart the server. The server reads it only at startup.

## The setup page opens the sign-in page

**Symptom:** `/manage/setup` goes to `/manage/login`, or the setup form shows "Setup has already been completed".

**Cause:** a member exists. The setup page creates only the first admin. After that, it is closed.

**Fix:** sign in with the first admin. To add more people, an admin sends an invite. Read [Members and invites](/docs/guide/members/). If you did not create the first admin, a different person did. Make sure that `SETUP_TOKEN` is set before the server is on the internet.

## The sign-in page asks for the password again after the code

**Symptom:** after wrong authentication codes, the portal shows "Too many attempts. Sign in again." on the sign-in page.

**Cause:** a sign-in allows 5 wrong codes. After the fifth wrong code, the server ends the sign-in. The code step also ends 5 minutes after the password step.

**Fix:**

1. Make sure that the clock of your phone is correct. An authenticator shows a new code each 30 seconds.
2. Sign in again with your email and password.
3. Type the current code from your authenticator, or a recovery code.

## The server cannot read the authenticator secret

**Symptom:** the code step shows "The server cannot read the authenticator secret. Check ENCRYPTION_KEY."

**Cause:** `ENCRYPTION_KEY` is not the key that encrypted the secret. The key changed, or it is missing.

**Fix:** set the old key again, or put it in `ENCRYPTION_KEY_PREVIOUS`. Read [When the key is lost](/docs/operate/secrets/#when-the-key-is-lost).

## A member lost the authenticator

**Symptom:** a member cannot sign in. The member does not have the authenticator app or a recovery code.

**Cause:** the portal has no link to reset two-factor authentication, and an admin cannot turn it off for a different member.

**Fix:** an admin removes the member and sends a new invite. Read [If you cannot sign in](/docs/guide/account/#if-you-cannot-sign-in).

### The only admin lost the authenticator

The product has no recovery path for this case:

- The server does not let you remove or demote the last admin. It shows "You cannot remove the last admin".
- `SETUP_TOKEN` works only when no member exists.
- A member cannot turn off two-factor authentication while the admin setting requires it.

Prevent this problem:

- Keep two or more admins.
- Tell each admin to keep the recovery codes in a safe place, such as a password manager.
- When a member uses a recovery code, tell the member to make new codes on **My Profile**.

## The links in notifications go to the wrong address

**Symptom:** an email, a text message or a webhook has links to `localhost`, to an internal host name, or to an old address. Some webhook payloads have no `incident.url`.

**Cause:** the links use the **Public URL** setting. When that setting is empty, they use `SITE_URL`. When both are empty, the messages have no links to the status page.

**Fix:** set **Public URL** in **Manage → Settings → General**, or set `SITE_URL`. Use the `https://` address of the status page. Read [Settings](/docs/guide/settings/).

## An agent cannot connect to the MCP server

| Response                                                                         | Cause                                                                                   | Fix                                                                                                                                                                  |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401` with "Missing or invalid agent token"                                      | The request has no bearer token, or the token is revoked, expired or not correct.       | Make a new API token on the agent page, or connect again with OAuth. Read [Connect an agent](/docs/agents/connect/).                                                 |
| `405` with "Method not allowed. This server is stateless; use POST."             | The client sent `GET` or `DELETE`. The MCP server accepts only `POST`.                  | Use the Streamable HTTP transport. Do not use the old SSE transport.                                                                                                 |
| The OAuth sign-in opens a page on the wrong host                                 | The OAuth metadata uses the **Public URL** setting, or else the host of the request.    | Set **Public URL** or `SITE_URL` to the address that the agent uses. A proxy must send the `Host` or `X-Forwarded-Host` header.                                       |
| A tool call returns a message about a permission                                 | The agent does not have the permission for that tool.                                   | An admin gives the permission on the agent page. Read [Agent permissions](/docs/agents/permissions/).                                                                |

## An email does not make an alert

The page of the email provider in **Manage → Settings → Alerts** shows the time and the cause of the last refused request.

| Response or note | Cause | Fix |
| --- | --- | --- |
| `404` with `not_found` | The URL at the provider is old or not correct. | Select **Make a new URL** and put the new URL in the provider settings. |
| `signature` or `timestamp` | The signature key does not match, or the server clock is wrong. | Save the public key or the signing secret again. Sync the server clock. |
| `credentials` | The server cannot decrypt the Resend secrets. | Set the `ENCRYPTION_KEY` that saved them, or save the secrets again. Read [Secrets and key rotation](/docs/operate/secrets/). |
| `format` | The request is not an email that the server can parse. | Check the settings of the provider. Read [Inbound email](/docs/reference/inbound-email/). |
| The response is `200` with `no_source` | No recipient is the address of an enabled source. | Copy the address from the source page. |

Read [Alerts from email](/docs/guide/alerts/).

## Other problems

- **The status page shows old data:** the read cache keeps data for `CACHE_TTL`. Read [Read cache](/docs/operate/scaling/#read-cache).
- **The two-factor pages fail on an Arm computer:** the image is for `linux/amd64` only. Read [CPU architecture](/docs/deploy/choose-a-platform/#cpu-architecture).
- **A webhook to a private address is not sent:** the server sends webhooks only to public addresses by default. Read [Private addresses](/docs/reference/webhooks/#private-addresses).
- **The encryption key is lost:** read [When the key is lost](/docs/operate/secrets/#when-the-key-is-lost).

## Get help

If this page does not solve your problem, open an issue on [GitHub](https://github.com/jaredwray/incident-command/issues). Give the version of the image, the platform, the store, and the error message. Do not put secrets in the issue. To report a vulnerability, read the [security policy](https://github.com/jaredwray/incident-command/blob/main/SECURITY.md).
