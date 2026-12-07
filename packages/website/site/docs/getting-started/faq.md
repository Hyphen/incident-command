---
title: Frequently asked questions
navTitle: FAQ
description: Short answers about the license, the hosted version, monitors, data storage, agent safety, CPU architecture, security reports and help.
order: 4
---

This page gives short answers to the questions that people ask before they use Incident Command. Each answer links to the page with the details.

## Is Incident Command free?

Yes. Incident Command is open source under the [MIT license](https://github.com/jaredwray/incident-command/blob/main/LICENSE). You can use it, change it and run it for a company at no charge.

You pay only for the infrastructure that you use: the container host, the database, and the email or text message providers. Read [Choose a platform](/docs/deploy/choose-a-platform/).

## Is there a hosted version?

No. The project does not sell a hosted service. You run the server on your own infrastructure.

[dev.incident-command.org](https://dev.incident-command.org) is a development server. It runs the code on the `main` branch, and its data can change at any time. Do not use it for a real status page.

## Does Incident Command monitor my services?

No. Incident Command does not send checks to your services. It tells your customers about the status that your team or your tools report.

A service status changes in these ways:

- A person declares an incident, posts an update or schedules maintenance in the portal.
- A person sets the status of a service by hand.
- An agent or a script uses the MCP server. Your monitor or alert tool can open an incident or set a service status through it.

The uptime bars come from the history of these status changes. Read [Monitors and alerts](/docs/agents/monitor-alerts/) and [How incidents change the service status](/docs/guide/incidents/#how-incidents-change-the-service-status).

## Can one server show more than one status page?

No. One deploy serves one status page with one set of settings.

- To show different areas of one product, use regions. The status page then shows an Overview tab and a tab for each region. Read [Services and regions](/docs/guide/services/).
- To show a different product, run a second deploy with its own data. With PostgreSQL, the second deploy can use the same database with a different `DATABASE_TABLE_PREFIX`. With MongoDB, set a different `DATABASE_NAME`. Read [Environment variables](/docs/reference/environment-variables/#storage).

## Where is my data?

Your data is in the database that you select: PostgreSQL or MongoDB. Without a database, the server uses the memory store, and the data goes away when the server stops.

The server sends notifications through the providers that you add. The server encrypts the provider credentials and the authenticator secrets with your `ENCRYPTION_KEY`. Read [Databases](/docs/operate/databases/) and [Secrets and key rotation](/docs/operate/secrets/).

## Is it safe to connect an AI agent?

An agent can do only what an admin allows. A new agent can read the status page and write notification drafts. It cannot publish or notify subscribers.

- A person must approve each draft. An agent cannot approve a draft. This rule also applies to an agent that can publish.
- An admin gives more permissions to each agent separately.
- The portal records the activity of each agent.

Read [Agent permissions](/docs/agents/permissions/) and [Review notification drafts](/docs/guide/drafts/).

## Does it run on Arm processors?

The image is for `linux/amd64` only. On an Arm host, run the image with amd64 emulation, or use an amd64 instance type. A build from source on Arm builds, but the two-factor pages fail. Read [CPU architecture](/docs/deploy/choose-a-platform/#cpu-architecture).

## How do I upgrade?

Read the release notes. Back up the database. Then change the image tag to the new version. Deploy the new version. The server updates the tables and the indexes when it starts. A release that needs work from you has an "Upgrade notes" heading. Read [Upgrades and backups](/docs/operate/upgrades/).

## How do I report a security problem?

Follow the [security policy](https://github.com/jaredwray/incident-command/blob/main/SECURITY.md). [DEFENSE_IN_DEPTH.md](https://github.com/jaredwray/incident-command/blob/main/DEFENSE_IN_DEPTH.md) tells how the project protects its code and its releases. For the protections in the product, read [Security overview](/docs/operate/security/).

## Where do I get help?

- To report a bug or ask for a feature, open an issue on [GitHub](https://github.com/jaredwray/incident-command/issues).
- To fix a problem on your server, read [Troubleshooting](/docs/operate/troubleshooting/).
- To change the code or the docs, read the [contribution guide](https://github.com/jaredwray/incident-command/blob/main/CONTRIBUTING.md).
