# GembaLoop

[日本語](README.ja.md)

**A self-hosted loop for 5S, daily work, inspections, corrective actions and kaizen — for small factories, warehouses, shops and workshops.**

GembaLoop keeps the cycle *notice → fix → confirm → sustain* in one place: recurring tasks with fair rotas, checklists that turn NG items into corrective actions, a board to work them through review, a floor map that shows the state of every zone, and reports that show whether it is sticking. It runs on a PC or NAS you already own. It needs no paid service, no cloud account and no external AI.

> "GembaLoop" is a **working title**. The name and any trademark questions have not been cleared.

## Status

Version 0.1.0, unreleased. State as of 2026-12-08, on the machine where this version was written:

- **Implemented and tested on PGlite.** All V1 features below are implemented. 118 unit, integration and contract tests pass on PGlite, an in-process build of PostgreSQL. 2 more tests run only on a real PostgreSQL server.
- **End-to-end flows passed in a browser (2026-12-07).** Eight flows (server API loop, offline outbox, service worker cache contents and offline shell, demo loop, layout and accessibility sweep, scheduled check plus a real backup and restore through the settings screen, a backup restored into a second empty installation, latency probe) were run through a Playwright browser driver against a production build with the sample-data profile. They were not run again after the integration fix of 2026-12-08, which changed no screen code.
- **Limits of the checks.** The isolated R1 Compose proof does not cover a new machine’s first dependency download, the repository’s standalone smoke command, or the complete Playwright command-line suites. Browser flows listed above were not rerun after R1. These are not public deployment or device-test claims.
- **Optional Inventory Hub link: read-only in both directions, with the paired Inventory Hub OSS reverse-panel build.** Docker Compose with separate PostgreSQL 17 databases and named HTTPS verified that GembaLoop reads finalized counts and that Inventory Hub reads explicitly shared improvement titles, status and due dates by location. The Inventory Hub screen was checked separately with fictional fixtures. Older Inventory Hub OSS R4 has no reverse reader. Neither side changes the other; [setup and exact tested scope](docs/integration/inventory-hub.md).
- **Not deployed anywhere.** There is no public demo site. You run the demo locally.
- **Security.** An independent read-only code review was done and its findings were fixed. No external audit or penetration test has been done.

Details: [verification status](docs/architecture/overview.md#tests-and-checks), [performance measurements](docs/operations/performance.md).

## Screenshots

Taken from the implemented application with the synthetic sample data.

| Home | Improvement board |
|---|---|
| ![Home, desktop, dark theme](docs/screenshots/desktop-1440x900-dark-home.png) | ![Improvement board, desktop, dark theme](docs/screenshots/desktop-1440x900-dark-improvements.png) |

| Checklist | Floor map |
|---|---|
| ![Checklist, desktop, dark theme](docs/screenshots/desktop-1440x900-dark-inspection.png) | ![Floor map, desktop, dark theme](docs/screenshots/desktop-1440x900-dark-map.png) |

| Light theme | Phone |
|---|---|
| ![Home, desktop, light theme](docs/screenshots/desktop-1440x900-light-home.png) | <img src="docs/screenshots/phone-390x844-dark-home.png" alt="Home on a phone, dark theme" width="240"> |

More sizes and screens are in [`docs/screenshots/`](docs/screenshots).

## Features

| # | Area | What V1 does |
|---|---|---|
| 1 | Home | Today's completion rate, open and overdue improvements, my tasks, floor map, recent improvements. Workers see their own work first; leaders also see the whole site. A rate with nothing scheduled is "n/a", never 0% |
| 2 | Daily work and rota | Cleaning and inspection tasks on daily, weekly, monthly or every-N-days cycles; closed weekdays and per-day exceptions; several assignees per turn; fair round-robin rotation; swap and reassignment with history; preview before saving. Past days are closed |
| 3 | Checklists | Templates with versions, duplication and archiving; OK / NG / N/A, numeric limits and scores; required comment or photo on NG. The version is fixed when a check starts. Drafts, submission and audited corrections. Unanswered is never OK |
| 4 | Corrective actions and improvements | Open → in progress → awaiting review → done, with send-back and reopen; owner, due date, priority, category; link to the source check; before / after photos; full history; optional reviewer separation; recurrence tracking. Board, list and detail views, usable by keyboard |
| 5 | Floor map | Draw zones as rectangles or polygons with or without a background image; move, reshape, zoom. Each zone shows its state as text and symbol, not colour alone. Printable QR labels |
| 6 | Schedule | Rota table and day / week / month calendar with filters, publishing, and a change history per task. The calendar also shows when open improvements are due |
| 7 | Photos and records | Before / after comparison, inspection and task history, improvement plans and retrospectives |
| 8 | Reports | Completion, missed work, NG findings and improvement trends by period, zone and team. CSV and JSON export with formula-injection protection; PDF through the browser's print dialog with a print layout |
| 9 | Signage mode | A read-only board for a wall display, paired with a code, revocable, without names or photos by default. "Live" reflects the real age of the data |
| 10 | Settings | Organisation, users and teams, zones, notifications, language and theme, backup and restore with a dry run, integration, audit log, help |
| 11 | Inventory Hub integration | Optional, read-only: GembaLoop displays finalized counts by location; the paired Inventory Hub OSS reverse-panel build shows explicitly shared improvement title, status and due date. Each app remains standalone; an outage does not block normal work |
| 12 | AI assistance and IoT | **Not in V1.** Designed as optional V2 adapters only; see the [V2 roadmap](docs/roadmap-v2.md) |

Also: Japanese and English; dark, light and system themes; installable as a web app on iPad, Android, iPhone and PC; in-app notifications.

### What it deliberately does not do

- **No offline sync.** When the server is unreachable, three actions (save a checklist draft, mark a task done, register an improvement) wait on the device and are sent later. Everything else needs a connection.
- **No push notifications and no e-mail.** Notifications are in-app. Invite and password-reset links are handed over by an administrator.
- **No server-side PDF generator.** Reports are printed to PDF by the browser.
- **No two-factor authentication or single sign-on.**

## Quick start

### Try the demo (no account, about 5 minutes)

Requires Node.js 22.12 or newer with Corepack enabled.

```sh
pnpm install
pnpm build
GL_DB=pglite pnpm start -H 127.0.0.1
```

Open `http://localhost:3000/demo`. The demo runs the full application inside your browser with synthetic data; nothing is sent to a server. Follow the [5-minute demo](docs/guide/demo-5min.md).

`GL_DB=pglite` starts the server on an embedded database, so no PostgreSQL is needed for a first look. Add `GL_SEED_SAMPLE=1` to get sample data and sample logins in the signed-in application; see [Installation](docs/guide/install.md#evaluating-with-sample-data). The embedded database is for evaluation only: never use it for real data. `-H 127.0.0.1` keeps the evaluation server reachable from this computer only; without it, `next start` listens on all network interfaces (`0.0.0.0`).

### Run it for real (Docker Compose)

```sh
cp docker/env.example .env
# put three values generated with `openssl rand -hex 32` into .env
docker compose up -d --build
docker compose logs app | grep "setup code"
```

Open `http://localhost:3000/setup`, enter the setup code and create the first administrator. The full procedure, including TLS for access from tablets and phones, is in [Installation](docs/guide/install.md).

## Requirements

| | |
|---|---|
| Server | Docker with Compose, **or** Node.js 22.12+ and PostgreSQL 15+ |
| Host | An always-on PC, mini PC or NAS with roughly 1 GB of free memory |
| Clients | A current evergreen browser on iPad, Android, iPhone or PC |
| Network | https (through your own reverse proxy) for camera access and app installation on devices other than the host |

## Documentation

**Guides**

| | English | 日本語 |
|---|---|---|
| 5-minute demo | [demo-5min.md](docs/guide/demo-5min.md) | [demo-5min.ja.md](docs/guide/demo-5min.ja.md) |
| Installation | [install.md](docs/guide/install.md) | [install.ja.md](docs/guide/install.ja.md) |
| Configuration | [configuration.md](docs/guide/configuration.md) | [configuration.ja.md](docs/guide/configuration.ja.md) |
| Administrator manual | [admin-manual.md](docs/guide/admin-manual.md) | [admin-manual.ja.md](docs/guide/admin-manual.ja.md) |
| Worker manual | [worker-manual.md](docs/guide/worker-manual.md) | [worker-manual.ja.md](docs/guide/worker-manual.ja.md) |
| Customization (with AI prompts) | [customization.md](docs/guide/customization.md) | [customization.ja.md](docs/guide/customization.ja.md) |

**Operations**

| | English | 日本語 |
|---|---|---|
| Backup and restore | [backup-restore.md](docs/operations/backup-restore.md) | [backup-restore.ja.md](docs/operations/backup-restore.ja.md) |
| Troubleshooting | [troubleshooting.md](docs/operations/troubleshooting.md) | [troubleshooting.ja.md](docs/operations/troubleshooting.ja.md) |
| Performance | [performance.md](docs/operations/performance.md) | [performance.ja.md](docs/operations/performance.ja.md) |
| Inventory Hub integration | [inventory-hub.md](docs/integration/inventory-hub.md) | [inventory-hub.ja.md](docs/integration/inventory-hub.ja.md) |

**Architecture**

| | English | 日本語 |
|---|---|---|
| Overview | [overview.md](docs/architecture/overview.md) | [overview.ja.md](docs/architecture/overview.ja.md) |
| Database and ERD | [database.md](docs/architecture/database.md) | [database.ja.md](docs/architecture/database.ja.md) |
| HTTP API | [api.md](docs/architecture/api.md) | [api.ja.md](docs/architecture/api.ja.md) |
| Security model | [security.md](docs/architecture/security.md) | [security.ja.md](docs/architecture/security.ja.md) |
| V2 roadmap | [roadmap-v2.md](docs/roadmap-v2.md) | [roadmap-v2.ja.md](docs/roadmap-v2.ja.md) |

**Reference**

- [Architecture decision records](docs/adr/README.md)
- [Design: tokens, screens, components, states](docs/design/README.md)
- [Operation catalogue (generated)](docs/api/operations.json)
- [Open Factory Link v1 contract](contract/open-factory-link-v1.md) and its [OpenAPI description (generated)](contract/openapi.open-factory-link.json)
- [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Rules for AI coding agents](AGENTS.md)

## Security in brief

- Built-in accounts with scrypt password hashes, database sessions in an `HttpOnly` cookie, same-origin and CSRF-token checks, rate limits and lockout.
- Four roles plus team-restricted zones, enforced by the application **and** by PostgreSQL row-level security. The app connects with a role that cannot run DDL.
- Photos are verified by content, re-encoded (EXIF and GPS data removed), stored privately and served only through an authenticated route.
- Every change is written to an append-only audit log.
- Outbound integration requests go only to origins the server operator allow-listed.

Details: [Security model](docs/architecture/security.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Development

```sh
pnpm install
pnpm dev          # development server with an embedded database
pnpm typecheck
pnpm lint
pnpm test         # unit, integration and contract tests (PGlite)
pnpm build
pnpm verify       # all of the above plus secret, docs and licence checks
```

Every behaviour goes through the operation registry in `src/core/ops`, which is what keeps `/demo` equivalent to the real application. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [architecture overview](docs/architecture/overview.md) before changing code.

## License

[MIT](LICENSE) © 2026 GembaLoop contributors.

Third-party packages and their licences are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
