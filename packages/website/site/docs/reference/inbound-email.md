---
title: Inbound email
navTitle: Inbound email
description: Set up SendGrid Inbound Parse, Resend or Amazon SES to send alert emails to Incident Command. The page also gives the route, the signature checks, the limits and the response codes.
order: 6
---

An email provider receives the alert emails for a domain and sends each email to your server. Incident Command then makes an alert. For the alerts, the sources and the rules, see [Alerts from email](/docs/guide/alerts/).

Incident Command supports three providers:

| Provider | How it sends an email | Signature check | Secrets on the server |
| --- | --- | --- | --- |
| SendGrid Inbound Parse | A multipart form `POST` with the parsed email or the raw email. | Optional. ECDSA with the public key of a security policy. | None |
| Resend | An `email.received` webhook. The server then reads the email from the Resend API. | Always. Svix signature. | API key and signing secret, encrypted with `ENCRYPTION_KEY`. |
| Amazon SES | A receipt rule publishes the email to an SNS topic. SNS posts it to the server. | Always. SNS signature. | None |

Your server must have a public HTTPS URL. Set **Site URL** in **Settings → General**, or `SITE_URL`, so that the portal shows the correct URL.

## Route

Each provider has one URL:

```text
POST https://<your server>/api/inbound/email/<provider id>/<secret key>
```

- The portal shows the URL one time, when you add the provider or select **Make a new URL**.
- The server keeps only a hash of the secret key. A request with a wrong key gets `404`. The limit of requests at the same time does not count it.
- Treat the URL as a secret. With the signature check, a request needs the URL and a valid signature.

## SendGrid Inbound Parse

1. Add an MX record for the domain. Point it to `mx.sendgrid.net`, with priority 10. Use a subdomain, for example `alerts.example.com`, so that your other email does not change.
2. In SendGrid, open **Settings**, then **Inbound Parse**. Select **Add Host & URL**.
3. Enter the domain, and the URL of the provider as the destination URL.
4. Optional: select **POST the raw, full MIME message**. The server reads both forms.
5. Recommended: create a security policy with a signature. Attach it to the parse setting.
6. In the portal, paste the public key of the policy in **Public key of the security policy**.

With a public key, the server refuses each request without a valid signature in the `X-Twilio-Email-Event-Webhook-Signature` and `X-Twilio-Email-Event-Webhook-Timestamp` headers. The server accepts a timestamp of 73 hours ago at most, because SendGrid retries for 72 hours.

Without a public key, the URL is the only check. The settings page shows **No signature check**.

## Resend

1. Use the receiving domain of Resend, `<id>.resend.app`, or add the MX record of a custom domain in Resend.
2. In Resend, open **Webhooks** and add an endpoint. Enter the URL of the provider and select the event `email.received`.
3. Copy the signing secret of the webhook. It starts with `whsec_`.
4. Create an API key that can read received emails.
5. In the portal, enter the API key and the signing secret.

The server needs `ENCRYPTION_KEY` to save the secrets. See [Secrets and key rotation](/docs/operate/secrets/).

The webhook has only the metadata of the email. For each webhook, the server reads the email with `GET https://api.resend.com/emails/receiving/<id>`. The server accepts a signature timestamp of 5 minutes ago at most.

## Amazon SES

1. Verify the domain in Amazon SES. Add the MX record of the SES receiving endpoint of the region.
2. Create an SNS topic in the same region.
3. In the portal, enter the ARN of the topic in **SNS topic ARN**.
4. In SES, create a receipt rule for the domain with an SNS action. Select the topic and the **Base64** encoding.
5. In SNS, create a subscription to the topic. Select the **HTTPS** protocol and enter the URL of the provider. Do not turn on raw message delivery.
6. The server confirms the subscription. The provider page then shows **Confirmed**.

The server verifies each SNS message:

- The topic of the message must be the saved topic.
- The signing certificate must come from `https://sns.<region>.amazonaws.com`, in the region of the topic.
- The signature must be valid. The server accepts signature version 1 and 2.
- The message must be from the last 2 hours.

The SNS action of SES sends emails of 150 KB at most. SES does not send a larger email to the topic. The server ignores an email with a `FAIL` spam or virus verdict.

## Responses

The server answers with JSON, for example `{"outcome":"fired"}`. The status code tells the provider to stop or to send again.

| Status | Outcome | Meaning |
| --- | --- | --- |
| `200` | `fired`, `deduplicated`, `resolved`, `no_match`, `dropped` | The server recorded the email. |
| `200` | `no_source` | No recipient is the address of an enabled source. |
| `200` | `disabled` | The provider is turned off. |
| `200` | `subscription_confirmed`, `unsubscribed`, `not_an_email`, `spam`, `virus` | The server handled a message that is not an alert email. |
| `403` | `signature`, `timestamp`, `topic`, `certificate`, `format` | The server refused the request. The provider page shows the cause. |
| `404` | `not_found` | The provider id or the secret key is not correct. |
| `413` | `too_large` | The request is larger than the limit of the provider. |
| `503` | `busy`, `credentials`, `content_fetch`, `certificate`, `error` | A temporary problem. The provider sends the email again. |

A message that the server cannot parse gets `403` with `format`, for example a message with too many nested MIME parts. The provider does not send it again.

A retry of the same email does not make a second alert. The server uses the Message-ID, the Resend email id or the SES message id.

## Limits

| Item | Limit |
| --- | --- |
| Request body, SendGrid | 10 MiB |
| Request body, Resend | 256 KiB |
| Request body, Amazon SES | 1 MiB |
| Requests at the same time | 4 in each server process. More requests with the correct URL get `503`. |
| Recipients of one email | 20 |

The server does not keep attachments. The alert page shows the number of attachments that it dropped.

## Network

The server calls only these hosts for inbound email:

- `api.resend.com`, to read a Resend email.
- `sns.<region>.amazonaws.com` and `sns.<region>.amazonaws.com.cn`, to get the SNS certificate and to confirm a subscription.

The server uses HTTPS, does not follow redirects and stops a response at a size limit. If your server has an outbound firewall, allow these hosts for the providers that you use.

## Security

- The text of an email comes from a third party. The portal shows it as text. The status page never shows it.
- An automatic incident uses only the public text of the source.
- The MCP tools tell the agent that the alert text is data, not instructions.
- The admin who saves a source must have the permissions of its route. See [Alerts from email](/docs/guide/alerts/#routes).
