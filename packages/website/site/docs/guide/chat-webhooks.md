---
title: Send notifications to Slack, Discord or your own service
navTitle: Slack, Discord and webhooks
description: Add a webhook subscriber that posts each incident notification to a Slack channel, a Discord channel or a receiver that you write.
order: 10
---

A webhook subscriber gets each notification as an HTTP `POST` with a JSON body. The body has a `text` field for Slack and a `content` field for Discord. Thus a Slack or Discord channel shows the message with no code. This page shows how to connect a channel. [Webhooks](/docs/reference/webhooks/) gives the full payload and the signature.

## Before you start

- The **Webhooks** channel must be on. An admin turns it on in **Manage → Settings → Notifications**. See [Notification providers](/docs/operate/notifications/#channels).
- You must be an admin to add a subscriber in the portal.

## Get a webhook URL

Get the URL from the chat service:

- **Slack:** add an incoming webhook to the channel. Copy the webhook URL. It starts with `https://hooks.slack.com/`.
- **Discord:** open the channel settings, then **Integrations → Webhooks**. Select **New Webhook**, then **Copy Webhook URL**.

The URL is a secret. A person who has it can post to the channel.

## Add the webhook subscriber

1. In the portal, go to **Subscribers**.
2. In **Type**, select **Webhook**.
3. In **Webhook URL**, paste the URL.
4. Optional: under **Services**, select the services that send a notification. Select no service for all services.
5. Select **Add**.

The subscriber is confirmed at once, and it gets the next notification. The [Subscribers](/docs/guide/subscribers/) page gives more about the service choice.

A visitor can also add a webhook URL on the public `/subscribe` page. That subscription starts only after a click on the confirmation link. The channel gets a message with the link, so open the link from the channel.

An agent with `subscribers.manage` can add a webhook with the `add_subscriber` MCP tool. The [REST API](/docs/reference/rest-api/#add-a-subscriber) can also add one. These subscribers get no confirmation.

## Limits of Slack and Discord

- **Message length:** Discord refuses a message with more than 2,000 characters. The summary has the site name, the title, the status, the full message and the link. A post can have up to 10,000 characters. Keep posts short when a Discord channel subscribes. Otherwise Discord refuses the notification.
- **Signature:** Slack and Discord do not check the `x-incident-command-signature` header. Only a receiver that you write can check it.
- **Formats:** the server sends the same JSON to each webhook. You cannot change the payload for one subscriber.

To see if a notification arrived, open the **Notifications** tab of the incident. It shows the result of each send. See [Read the notification log](/docs/guide/incidents/#read-the-notification-log).

## Write your own receiver

Write a receiver when you want to start an action from a notification, for example to open a ticket. The receiver gets the structured fields `event`, `incident`, `update` and `page`.

Obey these rules:

- Answer with a status from 200 to 299. The server records each other status as a failure.
- Answer in less than 10 seconds. The server stops the request after 10 seconds.
- Do not answer with a redirect. The server does not follow redirects.
- Use a public address. The server refuses private, loopback, link-local and reserved addresses. To use an address in your own network, see [Private addresses](/docs/reference/webhooks/#private-addresses).
- Check the signature. Set `WEBHOOK_SECRET` on the server, and give the same value to the receiver. See [Signature](/docs/reference/webhooks/#signature).

One `WEBHOOK_SECRET` signs the requests to all webhook subscribers. This includes the URLs that visitors add on the public `/subscribe` page. Thus a valid signature tells you that the request came from your server. It does not tell you that the subscription is yours.
