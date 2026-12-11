---
title: Architecture
navTitle: Architecture
description: The layout of the Incident Command code, the path of a request to the data store, and the location of the tests.
order: 1
---

This page is for contributors. It shows the layout of the code in `packages/app` and the path of a request through it. The [Introduction](/docs/#how-it-works) gives the diagram of the parts. To set up the repository and run the checks, read [CONTRIBUTING.md](https://github.com/jaredwray/incident-command/blob/main/CONTRIBUTING.md).

## Code layout

The paths are relative to `packages/app/src`.

| Path                 | Contents                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `lib/domain`         | Types, zod input schemas, permissions, and the status, region and uptime logic. This code is pure: it does not read the store.  |
| `lib/store`          | The `DocumentStore` interface, the memory, PostgreSQL and MongoDB adapters, and the `CachedStore` wrapper.                      |
| `lib/services`       | The business logic. Each service checks the permissions of the actor before it reads or writes data.                            |
| `lib/mcp`            | The MCP server, its tools, the HTTP handler and the OAuth logic.                                                                |
| `lib/notifications`  | The notifier, the templates, the webhook and SendGrid providers, and the notification queue.                                    |
| `lib/alerts`         | The inbound email adapters for SendGrid, Resend and Amazon SES, the SNS signature check and the MIME parser.                    |
| `lib/config.ts`      | The environment variables, parsed with zod.                                                                                     |
| `lib/app.ts`         | `getApp()`: it connects the configuration, the store, the notifier and the services one time for each process.                  |
| `app`                | The Next.js pages, route handlers and server actions. They are thin and call the services.                                      |
| `components`         | Presentational React components.                                                                                                 |

## The path of a request

Each entry point gets the app from `getApp()` and calls a service. No entry point reads or writes the store directly.

```
 status page, /api/v1/status ──┐
 portal page (requireMember) ──┤
 server action                 ├──▶ service ──▶ requirePermission(actor, …)
   (requireMemberForAction) ───┤        │
 /api/v1/subscribers ──────────┤        ▼
 /api/mcp tool call ───────────┘   CachedStore ──▶ DocumentStore adapter
```

1. The entry point finds the actor:
   - A portal page calls `requireMember()`. It can use the session cache.
   - A server action calls `requireMemberForAction()`. It always reads the session and the member from the store.
   - The MCP handler and the subscriber API read the bearer token. The token is an OAuth access token or an `icmd_` API token.
   - The public pages use no actor. They call read methods that need no permission.
2. The service calls `requirePermission(actor, permission)` in `lib/services/context.ts`. If the actor does not have the permission, it throws a `PermissionDeniedError`.
3. The service validates the input with a zod schema from `lib/domain/schemas.ts`. Input that is not valid throws a `ValidationError`.
4. The service reads and writes through the store. The store is a `CachedStore` that wraps the adapter. See [Store adapters](/docs/contribute/store-adapters/).

Thus the portal, the API and the MCP server obey the same rules. A permission check in a page or a tool only hides a control. The check in the service is the one that protects the data.

## Permissions and roles

`lib/domain/permissions.ts` holds each permission, its label, its minimum role and if an agent can hold it. `can(actor, permission)` gives the answer for a member, an agent or the system actor.

- A member gets the permissions of their role.
- An agent with an API token gets its own permission list.
- An agent with an OAuth connection gets its own list, limited by the role of the member who connected it.

[Agent permissions](/docs/agents/permissions/) gives the table for users.

## The MCP server

`lib/mcp/handler.ts` serves `POST /api/mcp`. Each request is independent:

1. The handler finds the agent from the bearer token. Without a valid token, it returns `401`.
2. It calls `createMcpServer()` in `lib/mcp/server.ts` to make a new server for this agent.
3. `createMcpServer()` registers only the tools that the agent can use. It puts each other tool in a `denied` map, with the permission that the agent does not have.
4. A call to a denied tool returns a `forbidden` error that names the permission. The activity log records the call.
5. The handler closes the server after the response.

A tool handler calls a service, the same as a portal page. An `AppError` becomes a tool error with its code. Each other error becomes `internal_error: Something went wrong`.

## Errors and flash messages

`lib/errors.ts` holds the error classes. An expected failure throws an `AppError` subclass, for example `NotFoundError`, `ConflictError` or `ValidationError`. Each class has a code, and each code has an HTTP status.

A portal server action shows its result with a flash code. The codes and their text are in `lib/flash-messages.json`.

- After a success, the action redirects with `?notice=<code>`.
- Most actions run the service call in `attempt()` from `lib/manage/forms.ts`. If the call throws an `AppError`, `attempt()` redirects with `?error=<code>`. `flashCodeForError()` in `lib/flash.ts` selects the code.
- A form that uses `useActionState` gets the error message as `{ error }` and shows it in the form.

The page reads the code from the address and shows its text. An unknown code shows nothing.

## Notifications

When a person or an agent publishes an update, the incident service makes a notification job. The job sends to each subscriber through the notifier.

- The notifier in `lib/notifications/notifier.ts` loads `providers.ts` on the first send. That file loads airhorn and the AWS and Twilio SDKs. The load takes more than 0.5 seconds and approximately 85 MiB, so the server does not load it at start.
- A load failure affects only the notifications.
- With a saved queue (Redis, RabbitMQ or NATS), the job goes to the queue. The queue loads `queue-providers.ts` when an admin saves a provider, and when the server starts with a saved provider. If the queue cannot load, the server sends the notifications in this process.

The server records the result of each send. The **Notifications** tab of an incident shows the records. See [Notification providers](/docs/operate/notifications/).

## Tests

The tests are in `packages/app/test`:

- `test/**/*.test.ts` files run in Node.
- `test/**/*.test.tsx` files run in jsdom. `test/ui/setup.ts` mocks `next/headers` and `next/navigation`.
- A service test uses `createTestContext()` from `test/helpers.ts`. It gives the services on a memory store and a fake notifier.
- A page or action test uses `setupApp()` and `signIn()` from `test/ui/app.ts`.
- `test/store/contract.ts` holds the tests that each store adapter must pass.

The coverage of `packages/app/src` must stay at 100% for lines, branches, functions and statements. `pnpm test` fails below that level. Reach a line through its public entry point. If no caller can reach a branch, remove the branch.
