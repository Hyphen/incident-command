---
title: Your first incident
navTitle: Your first incident
description: A tutorial on the demo server. Add a service, declare an incident, post updates, resolve it, and see the result on the status page, the history, the RSS feed and the Markdown pages.
order: 3
---

This tutorial shows the full life of an incident. You add a service, declare an incident, post two updates and resolve the incident. Then you see the result on each public page. The tutorial takes approximately 10 minutes.

## Before you start

- Start the demo server. Follow [Run the image with demo data](/docs/getting-started/quick-start/#run-the-image-with-demo-data).
- Create the first admin at `http://localhost:3000/manage/setup`, and sign in.

The demo server uses the memory store. All your changes go away when the container stops. The demo has no subscribers, so this tutorial sends no notifications.

In the steps, `http://localhost:3000` is the address of the demo server.

## Look at the status page

1. Open `http://localhost:3000`.
2. Read the banner. It shows "We're fully operational".
3. Find the demo services: **Website**, **Dashboard**, **REST API**, **Webhooks** and **Database**.
4. Find the **Upcoming maintenance** section. It shows the demo maintenance "Database upgrade".

Keep this tab open. You use it again after each step.

## Add a service

1. Open `http://localhost:3000/manage` in a new tab.
2. Select **Services** in the sidebar.
3. In **Add a service**, type `Search` in **Name**.
4. Type `API` in **Group**. The service then shows with **REST API** and **Webhooks**.
5. Type `Product search` in **Description**.
6. Select **Add service**.

Refresh the status page. **Search** shows in the **API** group with the status **Operational**. For more about services, read [Services and regions](/docs/guide/services/).

## Declare an incident

1. Select **Incidents** in the sidebar.
2. Select **Declare incident**.
3. Type `Search results are slow` in **Incident Title**.
4. In **Status**, select **Investigating**.
5. In **Impact**, select **Minor**.
6. Type this text in **Message**: `Search results are slow. We look for the cause.`
7. Under **Affected services**, select **Search**.
8. Keep **Set affected services to** at **Automatic**.
9. Keep **Notify subscribers** selected.
10. Select **Declare incident**.

The incident page opens and shows "Incident declared".

Refresh the status page:

- The banner shows "We're experiencing degraded performance". The impact **Minor** sets the affected services to **Degraded performance**.
- A card for the incident shows under the banner, with the message.
- **Search** shows **Degraded performance**.

## Post an update

Tell visitors that you found the cause.

1. On the incident page, select **Posts**.
2. Select **Create a post**.
3. In **Status**, select **Identified**.
4. Type this text in **Message**: `A slow database index causes the problem. We will rebuild the index.`
5. Select **Post update**.

Refresh the status page. The incident card shows the status **Identified** and the new message.

Do the same steps again with the status **Monitoring** and this message: `We rebuilt the index. We monitor the response times.`

The new posts do not change the status of **Search**. To change the status of a service in a post, use **Set affected services to** or **Status of each service**. Read [Post an update](/docs/guide/incidents/#post-an-update).

## Resolve the incident

1. On the incident page, select **Posts**.
2. Select **Create a post**.
3. In **Status**, select **Resolved**.
4. Type this text in **Message**: `Search response times are normal again.`
5. Keep **Set affected services to** at **Automatic**.
6. Select **Post update**.

**Search** goes back to **Operational**, and the incident moves to the **Resolved** card on the **Incidents** page.

## See the result on the public pages

Each public page now shows the incident.

| Page                                   | What you see                                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `http://localhost:3000`                | The banner shows "We're fully operational". The incident is in **Recent incidents**.                             |
| The incident page                      | The four posts under **Updates**. On the portal incident page, select **View public page** to open it.          |
| `http://localhost:3000/history`        | The incident in the list of this month, with the demo incidents.                                                 |
| `http://localhost:3000/feed.xml`       | One RSS item for each post of the incident.                                                                      |
| `http://localhost:3000/llms.txt`       | The status page in Markdown. The incident is under "Recent incidents".                                           |
| `/incidents/{id}.md`                   | The incident in Markdown, with all the posts. Use the id from the address of the incident page.                  |

The uptime bar of **Search** for today shows **Degraded performance**. Degraded performance counts as uptime, so the uptime percentage stays at 100%. Read [How incidents change uptime](/docs/guide/incidents/#how-incidents-change-uptime).

## Next steps

- Let an AI agent write the next update as a draft: [Connect an agent](/docs/agents/connect/).
- Learn about maintenance, edits and deletes: [Incidents and maintenance](/docs/guide/incidents/).
- Send notifications to subscribers: [Subscribers](/docs/guide/subscribers/) and [Notification providers](/docs/operate/notifications/).
- Run the server with a real database: [Choose a platform](/docs/deploy/choose-a-platform/).
