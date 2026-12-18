<p align="center">
  <img src="https://incident-command.org/logo.svg" alt="Incident Command" width="160">
</p>

# Incident Command

Agent-based incident command. Status page, notifications and MCP in one open source server.

**Documentation: [incident-command.org](https://incident-command.org)**

## Quick start

Run the latest image with demo data. Use a setup token of at least 32 characters.

```bash
docker run --rm -p 3000:3000 \
  -e SEED_DEMO=true \
  -e SETUP_TOKEN=change-me-with-a-32-length-token \
  hyphenai/incident-command:latest
```

Open http://localhost:3000 for the status page. Open http://localhost:3000/manage/setup to create the first admin with the `SETUP_TOKEN`.

The demo keeps its data in memory. For production, set `DATABASE_URI` to a PostgreSQL or MongoDB database. Read [Docker and Compose](https://incident-command.org/docs/deploy/docker/).

## Tags

| Tag      | Example  | Points to                        |
| -------- | -------- | -------------------------------- |
| Version  | `1.2.3`  | One release. It does not change. |
| Minor    | `1.2`    | The latest patch release of 1.2. |
| Major    | `1`      | The latest minor release of 1.   |
| `latest` | `latest` | The latest release.              |

Use a full version tag in production. The image is `linux/amd64`. On an Arm computer, add `--platform linux/amd64`.

## Links

- [Documentation](https://incident-command.org)
- [Choose a platform](https://incident-command.org/docs/deploy/choose-a-platform/)
- [Environment variables](https://incident-command.org/docs/reference/environment-variables/)
- [Upgrades and backups](https://incident-command.org/docs/operate/upgrades/)
- [Source code on GitHub](https://github.com/Hyphen/incident-command)
- [Security policy](https://github.com/Hyphen/incident-command/blob/main/SECURITY.md)

Incident Command is open source under the [MIT license](https://github.com/Hyphen/incident-command/blob/main/LICENSE).
