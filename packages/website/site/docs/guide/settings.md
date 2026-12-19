---
title: Settings
navTitle: Settings
description: Change the name, links, uptime window and two-factor rule of your status page, turn notification channels on and off, add webhook endpoints and alert sources, and clear test incidents in development mode.
order: 8
---

The **Settings** page has five sections: **General**, **Branding**, **Notifications**, **Webhooks** and **Alerts**. Select a section at the top of the page.

You must be an admin to use the **Settings** page.

## General

The **General** section has the main options of the status page.

![The General section of the settings](/images/manage-settings.png)

| Field                                 | What it does                                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Name**                              | The name of the status page. The status page, the portal and the notifications show it.                          |
| **Public URL**                        | The address of the status page, for example `https://status.example.com`. Notifications and invite links use it. |
| **Support URL**                       | An address for help. The status page shows a **Support** link to it in the header.                               |
| **Uptime window (days)**              | The number of days in the uptime bars and the uptime percentages. Use a number from 7 to 365. The default is 90. |
| **Description**                       | An optional text. The status page shows it under the status banner.                                              |
| **Require two-factor authentication** | Each member must use an authenticator app. This option is on by default.                                         |

## Change the general settings

You must be an admin.

1. Go to **Settings**.
2. Change the fields in the **General** section.
3. Select **Save settings**.

The page shows "Settings saved".

Set the **Public URL** before you send notifications. Emails, text messages and webhooks use it for the incident links, the confirmation links and the unsubscribe links. When the field is empty, the server uses `SITE_URL`. See [Environment variables](/docs/reference/environment-variables/).

## Make two-factor authentication necessary

You must be an admin.

1. Go to **Settings**.
2. In **Two-factor authentication**, select or clear **Require two-factor authentication**.
3. Select **Save settings**.

When the option is on, a member without an authenticator must set one up before the member opens the portal. A member cannot turn off two-factor authentication. For the steps of a member, see [When two-factor authentication is necessary](/docs/guide/account/#when-two-factor-authentication-is-necessary).

When you clear the option, members keep their authenticators.

## Development

The **General** section shows the **Development** card when the server is in development mode. See [Environment variables](/docs/reference/environment-variables/).

The server is in development mode in one of these cases:

- `NODE_ENV` is `development`. The `pnpm dev` command sets this value.
- `DEPLOYMENT` is `development`. The development Worker sets this value. The container image keeps `NODE_ENV` as `production`.

Leave `DEPLOYMENT` unset on a production server. The card stays hidden.

Use **Clear incidents** to delete your test data and start again. This action deletes these items:

- All incidents and maintenance, also the incidents that a member deleted from the public view.
- All drafts.
- The history of the notification sends.
- The uptime history of each service.

Each service then becomes **Operational**. The services, regions, members, subscribers, agents and settings stay. The agent activity log also stays.

## Clear the incidents in development mode

You must be an admin. You cannot undo this action.

`pnpm dev` is a development server. <https://dev.incident-command.org> is a development server too.

1. Go to **Settings**.
2. In the **Development** card, select **Clear incidents**.
3. In the dialog, select **OK**.

The page shows "All incidents are cleared. Each service is operational."

## Branding

The **Branding** section has the theme, the logo, the favicon, the custom CSS and the "Powered by" line. See [Branding in the portal](/docs/theming/branding/).

## Notifications

The **Notifications** section has one card for each notification channel: **Webhooks**, **Email** and **Text messaging**. A channel sends notifications and the confirmation links of the public subscribe page.

For each provider and its credentials, see [Notification providers](/docs/operate/notifications/).

![The Notifications section with the Queue card and the channel cards](/images/manage-notifications.png)

The top right corner of each card shows the state of the channel:

- **On**: the channel can send.
- **Off**: the channel does not send.
- **Not ready**: the channel is on, but it has no provider or no sender.

When a channel cannot send, its subscribers get no notifications. The public subscribe page does not offer that channel.

## Select a notification queue

You must be an admin.

With a queue, the server sends subscriber notifications in the background. Without a queue, the server sends them when you post. See [Notification queue](/docs/operate/notifications/#notification-queue).

1. Go to **Settings**, then **Notifications**.
2. In the **Queue** card, select a **Provider**: Redis, RabbitMQ or NATS. Select **No queue** to send without a queue.
3. Type the **Connection URI** of the queue, for example `redis://localhost:6379`.
4. Select **Save queue**.

The portal can save the connection URI only when `ENCRYPTION_KEY` is set on the server.

## Turn a channel on or off

You must be an admin.

1. Go to **Settings**.
2. Select **Notifications**.
3. In the card of the channel, select or clear the check box. The labels are **Send webhook notifications**, **Send email notifications** and **Send text message notifications**.
4. Select **Save channel**.

The page shows "Channel saved".

## Set the delivery strategy and the sender

You must be an admin. The **Email** and **Text messaging** cards have these fields:

- **Delivery strategy**: **Active/passive** sends through the first provider. The next provider sends only when a send fails. **Load balanced** sends each message through the next provider in turn.
- **Default from address** (email) or **Default from number or sender ID** (text messages): the sender for each provider that has no sender of its own.

Do these steps:

1. Go to **Settings**.
2. Select **Notifications**.
3. In the card of the channel, select the **Delivery strategy**.
4. Type the sender in the sender field.
5. Select **Save channel**.

## Providers

The **Email** and **Text messaging** cards have a **Providers** list. Each provider shows its type, its role and the credentials that are saved. The role is **Active**, **Passive 1**, **Passive 2** and so on, or **Load balanced**.

Use these buttons in the list:

- **Add provider**: adds a provider to the channel.
- **Move up** and **Move down**: change the order. With **Active/passive**, the first provider is active.
- **Edit**, then **Save provider**: changes the name, the sender or the credentials.
- **Remove**: removes the provider.

Only a person can change providers. An agent cannot add, change, move or remove a provider.

The server must have `ENCRYPTION_KEY` to save provider credentials. If it is not set, the page shows a message about it. See [Secrets and key rotation](/docs/operate/secrets/).

A channel can also use providers from environment variables. When the channel has no providers in the list, the card names these providers. When you add a provider in the portal, the channel does not use the environment providers.

## Allow private network addresses

You must be an admin. The **Webhooks** card has the **Allow private network addresses** check box.

The check box also applies to webhook endpoints. See [Webhooks](#webhooks).

When the box is clear, webhooks cannot post to hosts in a private network, for example `10.0.0.0/8`, `192.168.0.0/16` or `localhost`. Anyone can add a webhook on the public subscribe page. Thus, select this box only for an internal webhook.

1. Go to **Settings**.
2. Select **Notifications**.
3. In the **Webhooks** card, select **Allow private network addresses**.
4. Select **Save channel**.

## Webhooks

The **Webhooks** section has the webhook endpoints. An endpoint gets a signed request for each event that it selects. Use an endpoint to connect your own tools. For the events, the body and the signature, see [Event webhooks](/docs/reference/event-webhooks/).

The server must have `ENCRYPTION_KEY` to save signing secrets. If it is not set, the page shows a message about it. See [Secrets and key rotation](/docs/operate/secrets/).

You can add a maximum of 20 endpoints.

## Add a webhook endpoint

You must be an admin.

1. Go to **Settings**.
2. Select **Webhooks**.
3. In **Add an endpoint**, enter the **URL**.
4. Optional: enter a **Description**.
5. Select one or more events.
6. Select **Add endpoint**.
7. Copy the signing secret. Your receiver uses it to verify each request.

## Test a webhook endpoint

1. In the **Webhooks** section, select the URL of the endpoint.
2. In **Deliveries**, select **Send test event**.
3. Examine the result at the top of the page and in the delivery log.

A disabled endpoint also gets the test event. Thus, you can make sure that the receiver works before you turn on the endpoint again.

## Read the delivery log

The endpoint page shows each delivery, the newest first. Each delivery has its event, its state, its number of attempts and the cause of the last failure. Select **Body** to see the JSON that the server sent.

To send a failed delivery again, select **Send again**. The delivery keeps its id.

## Show or rotate the signing secret

1. Select the URL of the endpoint.
2. In **Signing secret**, select **Show secret** or **Rotate secret**.
3. If you selected **Rotate secret**, confirm the rotation.

After a rotation, each request has two signatures for 24 hours. Change the secret of your receiver in this time.

## Turn an endpoint on or off

1. Select the URL of the endpoint.
2. Select or clear **Send events to this endpoint**.
3. Select **Save**.

When the events of an endpoint fail for 5 days, the server disables the endpoint. The list shows **Disabled after failures**. Repair the receiver, send a test event, and then turn on the endpoint again.

## Alerts

The **Alerts** section has the email providers and the alert sources. An email to the address of a source creates an alert. A source can also create a draft incident or publish an incident.

- To add a provider or a source, see [Alerts from email](/docs/guide/alerts/).
- To set up SendGrid, Resend or Amazon SES, see [Inbound email](/docs/reference/inbound-email/).

The list of providers shows the state of each provider, for example **No signature check** or **Waits for the SNS subscription**.
