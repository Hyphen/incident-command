# Contributing to Incident Command

Thank you for your help. This guide tells how to set up the repository, run the checks and open a pull request. The user documentation is at <https://incident-command.org>.

## Repository layout

The repository is a pnpm workspace.

| Path                               | Contents                                                                                 |
| ---------------------------------- | ---------------------------------------------------------------------------------------- |
| `packages/app`                     | The Next.js app: the status page, the portal, the MCP server and the API.                |
| `packages/website`                 | The documentation site at incident-command.org, built with [docula](https://docula.org). |
| `Dockerfile`, `docker-compose.yml` | The container image and the local Compose stack. Build from the repository root.         |
| `deploy/`                          | Config files for the deploy guides.                                                      |
| `scripts/`                         | The Safe Chain bootstrap, the Wrangler Docker wrapper and the image smoke test.          |
| `.github/workflows/`               | CI, the image release and the deploys.                                                   |

`AGENTS.md` is the project guide for coding agents, and it is also a good summary for people. It describes the code layout, the conventions and the writing style.

The [Contribute section](https://incident-command.org/docs/contribute/architecture/) of the documentation site describes the architecture and tells how to add a store adapter.

## Set up

You need Node.js 24 and pnpm. Run `corepack enable` to get the pnpm version from `package.json`.

1. Clone the repository and install the dependencies from the repository root:

   ```bash
   pnpm install
   ```

2. Start the development server with demo data:

   ```bash
   SEED_DEMO=true SETUP_TOKEN=change-me pnpm dev
   ```

3. Open http://localhost:3000 and http://localhost:3000/manage/setup.

`pnpm dev` reads a `.env` file from `packages/app/`. Docker Compose reads the `.env` file in the repository root. Both files use the variables in `.env.example`.

Aikido Safe Chain checks each package that a package manager installs in the cloud environments (Codespaces, Cursor and Claude Code on the web). Do not bypass its shims. Read `AGENTS.md` for the rules.

## Commands

Run each command from the repository root.

| Command              | What it does                                                                  |
| -------------------- | ----------------------------------------------------------------------------- |
| `pnpm dev`           | Starts the app in development mode.                                           |
| `pnpm lint`          | Runs Biome and fixes what it can.                                             |
| `pnpm typecheck`     | Runs the TypeScript compiler.                                                 |
| `pnpm test`          | Runs Vitest with coverage.                                                    |
| `pnpm build`         | Makes the production build (standalone output).                               |
| `pnpm website:dev`   | Starts the documentation site with live reload.                               |
| `pnpm website:build` | Builds the documentation site into `packages/website/dist`.                   |
| `pnpm cf:dev`        | Runs the Cloudflare Worker and the container on your computer (needs Docker). |

## Before you open a pull request

1. Run `pnpm lint`, `pnpm typecheck` and `pnpm test`.
2. Keep the coverage of `packages/app/src` at 100% (lines, branches, functions and statements).
3. Update the documentation in `packages/website/site/docs` when you change a behavior that the docs describe.
4. Write the text in ASD-STE100 Simplified Technical English. `AGENTS.md` lists the rules.

The tests for the PostgreSQL adapter run against an in-process PostgreSQL ([PGlite](https://pglite.dev)). The MongoDB tests use [mongodb-memory-server](https://github.com/typegoose/mongodb-memory-server). You need no external services.

## Documentation

Each page is a Markdown file in `packages/website/site/docs/<section>/`. The front matter has `title`, `navTitle`, `description` and `order`. docula does not rewrite relative links, so link to other pages with site paths such as `/docs/deploy/docker/`. CI builds the site and checks its links on each pull request.

## Releases

A maintainer publishes a GitHub release with a tag such as `v1.2.3`. These workflows then run:

- `release-docker.yml` builds the image from the tag, runs a smoke test and pushes `hyphenai/incident-command` to Docker Hub. It logs in with a Docker OIDC connection of the `hyphenai` Docker organization. It needs the `DOCKERHUB_OIDC_CONNECTIONID` variable in the `docker-hub` environment. The connection ruleset allows only the subject claim of the `docker-hub` environment, with Image Push on `hyphenai/incident-command`.
- `release.yaml` deploys the documentation site, so the changelog shows the release. To deploy the site again without a release, run the workflow from the Actions tab. It needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets in the `website` environment.
- `deploy-production.yml` deploys the release to <https://status.hyphen.ai>. See [Production deploy](#production-deploy).

Put an "Upgrade notes" heading in the release notes when operators must do work for the release.

## Development Worker

The `deploy-development.yml` workflow deploys the `incident-command-development` Worker and its container to <https://dev.incident-command.org>. It runs on each push to `main`. You can also start it from the Actions tab. The job uses the `development` GitHub environment. The settings are in the `env.development` block of `packages/app/wrangler.jsonc`.

The workflow does these steps:

1. It installs the dependencies through Socket Firewall.
2. It runs `pnpm cf:deploy --env development` with the `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` secret in the environment. Wrangler builds the image from the root `Dockerfile` with the Docker engine of the runner. Then it pushes the image and deploys the Worker.

The `development` environment in `wrangler.jsonc` sets these items:

- The Worker name is `incident-command-development`.
- The Worker has the custom domain `dev.incident-command.org`. The `workers.dev` URL and preview URLs are off.
- Workers Logs keeps all `console` output and all invocation logs (`head_sampling_rate: 1`).
- `SITE_URL` is `https://dev.incident-command.org`.
- `DEPLOYMENT` is `development`. The **Settings** page then shows **Clear incidents**. The container keeps `NODE_ENV` as `production`.

An environment does not inherit `vars`, `containers` or `durable_objects`. The `env.development` block repeats them.

### One-time setup

1. Add the `incident-command.org` zone to the Cloudflare account that hosts the Worker. Wrangler creates the DNS record and the certificate for `dev.incident-command.org`. If a CNAME record for that hostname exists, delete it first.
2. Create a Cloudflare API token. Use the "Edit Cloudflare Workers" template, and limit it to the account and the `incident-command.org` zone. The token must have these permissions:
   - Account > Workers Scripts > Edit
   - Account > the Containers permission with edit access. Wrangler calls this scope `containers:write` ("Manage Workers Containers").
   - Zone > Workers Routes > Edit, for `incident-command.org`
3. In the GitHub repository, open **Settings > Environments** and create the `development` environment. You can add a deployment branch rule that allows only `main`.
4. Add these environment secrets to `development`:

   | Secret                               | Value                                     |
   | ------------------------------------ | ----------------------------------------- |
   | `CLOUDFLARE_API_TOKEN`               | The API token from step 2.                |
   | `CLOUDFLARE_ACCOUNT_ID`              | The account ID of the Cloudflare account. |
   | `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | A key from `openssl rand -base64 32`.     |

5. Set the Worker secrets (see the next section) before the first deploy.

### Worker secrets

The workflow does not set Worker secrets. Wrangler keeps them between deploys, so set each secret one time. Run the commands in `packages/app`:

```bash
npx wrangler secret put DATABASE_URI --env development
```

```bash
npx wrangler secret put SETUP_TOKEN --env development
```

If the Worker does not exist yet, wrangler asks to create it. A new secret makes a new version of the Worker. The container gets the new value on the next request.

| Secret             | Needed | Notes                                                                                                                      |
| ------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URI`     | Yes    | A PostgreSQL or MongoDB connection string. Without it, the container uses a memory store and loses its data when it stops. |
| `SETUP_TOKEN`      | Yes    | Protects `/manage/setup`. Without it, the first visitor becomes admin.                                                     |
| `ENCRYPTION_KEY`   | No     | Encrypts the provider credentials and the authenticator secrets.                                                           |
| `WEBHOOK_SECRET`   | No     | Signs webhook payloads.                                                                                                    |
| `SENDGRID_API_KEY` | No     | Email through SendGrid, when the email channel has no providers in the portal.                                             |

### Documentation site

The `release.yaml` workflow deploys the documentation site to <https://incident-command.org> for each published release and on a manual run. The Worker config is `packages/website/wrangler.jsonc`. Set up the `website` GitHub environment as in steps 2 to 4 above, without the server action key. The API token needs Account > Workers Scripts > Edit and Zone > Workers Routes > Edit for `incident-command.org`.

## Production deploy

The `deploy-production.yml` workflow deploys a release to the Azure Container Apps app at <https://status.hyphen.ai>. The workflow runs for each published release. It does not deploy a prerelease, or a release that GitHub does not show as the latest release. The job uses the `production` GitHub environment.

The workflow does these steps:

1. It waits until Docker Hub has the `hyphenai/incident-command:<version>` tag from `release-docker.yml`.
2. It gets an OIDC token from GitHub. Microsoft Entra ID exchanges the token for an access token of the deploy identity. The repository holds no Azure password or client secret.
3. It reads the container app from the Azure Resource Manager API. It changes only the image tag and gives the revision a new suffix. Azure then makes a new revision.
4. It waits until the new revision runs and is the latest ready revision. If the revision fails, the job fails. In single revision mode, the previous revision continues to get the traffic.
5. It checks `https://status.hyphen.ai/healthz`.

The workflow does not change the domain, the database, the environment variables or the secrets. Change these items in Azure.

### Before you publish a release

1. Read the "Upgrade notes" of the release.
2. If the release needs a new environment variable or secret, add it to the container app. Use `az containerapp secret set` and `az containerapp update --set-env-vars`. The workflow keeps the environment variables of the container app, so the new version starts with the change.
3. Make sure that you can restore the database to its state before the release. Azure Database for PostgreSQL Flexible Server makes automatic backups and can restore to a point in time. You can also make a backup:

   ```bash
   az postgres flexible-server backup create --resource-group incident-command \
     --name incident-command-db --backup-name before-1-2-3
   ```

4. Publish the release.

The workflow does not make a backup. A backup needs more Azure permissions for the deploy identity, and the automatic backups give the same protection.

### Deploy a specified version

Run the workflow from the Actions tab. Give the version, such as `1.2.3`. With no version, the workflow deploys the latest release. Each run makes a new revision. Thus a run with the version that is in production starts new replicas of that version.

### Go back to an earlier version

A manual run with an earlier version changes only the image. It does not change the data. A new version can change the stored data when it starts, and an earlier version can then fail to read the data. See [Upgrades and backups](https://incident-command.org/docs/operate/upgrades/).

If the release notes show no data change, run the workflow with the earlier version. If not, do these steps:

1. Restore the database to a time before the upgrade. Azure restores into a new server:

   ```bash
   az postgres flexible-server restore --resource-group incident-command \
     --name incident-command-db-restore --source-server incident-command-db \
     --restore-time 2026-01-31T10:00:00Z
   ```

2. Put the address of the new server in the `database-url` secret of the container app, with `az containerapp secret set`.
3. Run the workflow with the earlier version. The new revision reads the secret when it starts.
4. Make sure that the status page shows the correct data. Then delete the old database server.

The restore removes the data that the app wrote after the restore time.

### One-time setup

1. Create the container app as in the [Azure guide](https://incident-command.org/docs/deploy/azure/). The app must run the `docker.io/hyphenai/incident-command` image with a version tag. Keep the single revision mode, which is the default, and set `--min-replicas 1`.
2. Add the `status.hyphen.ai` custom domain to the container app, and set `SITE_URL` to `https://status.hyphen.ai`.
3. Create a managed identity for the deploy. The federated credential lets only jobs that use the `production` environment of this repository get a token:

   ```bash
   export RG=incident-command
   az identity create --resource-group $RG --name incident-command-github-deploy
   az identity federated-credential create --resource-group $RG \
     --identity-name incident-command-github-deploy --name github-production \
     --issuer https://token.actions.githubusercontent.com \
     --subject repo:Hyphen/incident-command:environment:production \
     --audiences api://AzureADTokenExchange
   ```

4. Create a role that can read and update a container app. The role cannot read the secrets of the app. Replace `SUBSCRIPTION_ID`:

   ```bash
   az role definition create --role-definition '{
     "Name": "Incident Command deploy",
     "Description": "Reads a container app and its revisions, and updates the container app.",
     "Actions": [
       "Microsoft.App/containerApps/read",
       "Microsoft.App/containerApps/write",
       "Microsoft.App/containerApps/revisions/read"
     ],
     "AssignableScopes": ["/subscriptions/SUBSCRIPTION_ID/resourceGroups/incident-command"]
   }'
   ```

5. Give the role to the identity, on the container app only:

   ```bash
   az role assignment create --role "Incident Command deploy" \
     --assignee-object-id "$(az identity show --resource-group $RG \
       --name incident-command-github-deploy --query principalId -o tsv)" \
     --assignee-principal-type ServicePrincipal \
     --scope "$(az containerapp show --resource-group $RG --name incident-command --query id -o tsv)"
   ```

6. In the GitHub repository, open **Settings > Environments** and create the `production` environment. Under **Deployment branches and tags**, select **Selected branches and tags**. Allow the `main` branch and the `v*` tags. This rule is necessary, because each job that uses the environment can get a token of the deploy identity. Add a tag ruleset that lets only maintainers create `v*` tags. A person who can create a `v*` tag can run a job in the environment.
7. Add these settings to the `production` environment:

   | Name                    | Type     | Value                                                                |
   | ----------------------- | -------- | -------------------------------------------------------------------- |
   | `AZURE_CLIENT_ID`       | Secret   | The `clientId` of the identity, from `az identity show`.             |
   | `AZURE_TENANT_ID`       | Secret   | The ID of the Microsoft Entra tenant, from `az account show`.        |
   | `AZURE_SUBSCRIPTION_ID` | Secret   | The ID of the Azure subscription, from `az account show`.            |
   | `AZURE_RESOURCE_GROUP`  | Variable | The resource group of the container app, such as `incident-command`. |
   | `AZURE_CONTAINER_APP`   | Variable | The name of the container app, such as `incident-command`.           |

If the update of the container app fails with an authorization error, the job prints the action that the role does not have. Add that action to the role.

## Security

Read [SECURITY.md](SECURITY.md) to report a vulnerability. Do not open a public issue with the details of a vulnerability.
