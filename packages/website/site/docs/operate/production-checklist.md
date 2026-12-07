---
title: Production checklist
navTitle: Production checklist
description: The settings and the checks to do before the status page goes live, with a link to the details of each item.
order: 7
---

Use this checklist before you give the status page address to your customers. Each item links to the page with the details.

## Before the server is on the internet

- [ ] Set `SETUP_TOKEN` to a long random value. Without it, the first visitor of `/manage/setup` becomes the admin. Read [First admin](/docs/operate/secrets/#first-admin-setup_token).
- [ ] Set `DATABASE_URI` to the URI of a PostgreSQL or MongoDB database. The memory store loses all data when the server stops. Read [Databases](/docs/operate/databases/).
- [ ] Set `ENCRYPTION_KEY` to at least 32 characters, for example from `openssl rand -base64 32`. The portal needs it to save provider credentials. Read [Encryption key](/docs/operate/secrets/#encryption-key).
- [ ] Keep a copy of `ENCRYPTION_KEY` in a safe place. Without it, a backup cannot decrypt the provider credentials, the queue connection URI or the authenticator secrets.
- [ ] Use an exact image tag, for example `1.2.3`. Do not use `latest`. Read [Select the image](/docs/deploy/choose-a-platform/#select-the-image).
- [ ] Optional: build your own image with a private server action key. The key of the public image is public. Read [Server action key](/docs/operate/secrets/#server-action-key).

## Address and HTTPS

- [ ] Serve the status page and the portal over HTTPS.
- [ ] Set `SITE_URL` to the public `https://` URL. The RSS feed and the Markdown pages use it in links, and an `https://` URL makes the session cookie `Secure`. Read [Environment variables](/docs/reference/environment-variables/#site).
- [ ] Make sure that the notification links use the public URL. They use **Public URL** in **Manage → Settings → General**, or `SITE_URL` when that setting is empty. Read [Subscriptions](/docs/operate/notifications/#subscriptions).

## Accounts

- [ ] Create the first admin. Set up an authenticator for that account. Read [After you deploy](/docs/deploy/after-deploy/).
- [ ] Keep **Require two-factor authentication** on. It is on by default. Read [Make two-factor authentication necessary](/docs/guide/settings/#make-two-factor-authentication-necessary).
- [ ] Invite a second admin. The portal cannot remove or demote the last admin. The product has no other way to recover a lost admin account. Read [Members and invites](/docs/guide/members/).
- [ ] Tell each admin to keep the recovery codes in a safe place. Read [Make new recovery codes](/docs/guide/account/#make-new-recovery-codes).

## Notifications

- [ ] Add an email or text message provider, and turn on the channels that you use. Read [Notification providers](/docs/operate/notifications/).
- [ ] If you send webhooks, set `WEBHOOK_SECRET`. Without it, the server sends webhooks without a signature. Read [Webhooks](/docs/reference/webhooks/).
- [ ] Test each channel before you add other subscribers. Subscribe your own address. Declare a test incident with **Notify subscribers** and with no affected services. Read the **Notifications** tab of the incident. Then delete the test incident from the public view. Read [Read the notification log](/docs/guide/incidents/#read-the-notification-log) and [Delete an incident](/docs/guide/incidents/#delete-an-incident).

## Health and capacity

- [ ] Add an HTTP health probe on `/healthz` if your platform ignores the `HEALTHCHECK` of the image. Read [Health check](/docs/operate/scaling/#health-check).
- [ ] Keep at least one instance on. The first request after an idle period is slow. Read [Health, cache and scale](/docs/operate/scaling/).
- [ ] Before you add a second instance, read [Run more than one instance](/docs/operate/scaling/#run-more-than-one-instance).

## Backups and upgrades

- [ ] Turn on automatic database backups, and restore one backup as a test. Read [Upgrades and backups](/docs/operate/upgrades/).
- [ ] Subscribe to the [GitHub releases](https://github.com/jaredwray/incident-command/releases). Read the "Upgrade notes" heading of each release before you upgrade.

## Last checks

- [ ] `GET /healthz` returns `200` with `"status":"ok"`.
- [ ] The status page shows your site name and your services. Read [Change the general settings](/docs/guide/settings/#change-the-general-settings).
- [ ] If you use agents, each agent has only the permissions that it needs. Read [Agent permissions](/docs/agents/permissions/).
- [ ] Read the [Security overview](/docs/operate/security/).
