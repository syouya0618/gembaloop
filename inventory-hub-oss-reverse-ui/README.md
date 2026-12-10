# Inventory Hub — OSS Edition

A free, open-source web app for **stock-takes** (physical inventory counts) in small companies, workshops and
warehouses without an IT department: count on tablets and phones, check, close and export.

### ▶ [Open the live demo][demo] (no sign-up, runs in your browser) · [日本語](README.ja.md)

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/hero-phone-en.webp">
  <img src="docs/images/readme/hero-en.webp" alt="The dashboard of the live demo in the dark theme, with fictional data: the demo guide leads through the stock-take in three steps (scan and enter quantities, review duplicates, close, finalise and export CSV).">
</picture>

The demo is the real app working on fictional data, inside your browser only: what you enter is saved in this browser
and never sent to a server. **Start over** brings the sample data back at any time. The language (Japanese or English)
follows your browser; switch it in _Settings & setup_.

## How it works

<p>
  <img src="docs/images/readme/step1-scan-en.webp" width="250" alt="1. The Edit count line dialog on a phone: the scanned item code B-0720 (Hex bolt M8, location B-01) with the quantity 40 entered, buttons Set to 0, +5, +10, +100 and Mark not counted, and the note that not counted and quantity 0 are kept apart.">
  <img src="docs/images/readme/step2-duplicates-en.webp" width="250" alt="2. The duplicates screen on a phone: two lines of item B-0720, 40 pcs at B-01 and 12 pcs at B-04 (total 52), marked To review, with the Mark as reviewed button.">
  <img src="docs/images/readme/step3-export-en.webp" width="250" alt="3. The count sessions screen on a phone: the selected session is Exported; the export history shows a final export of 12 rows with the buttons CSV (with BOM for Excel), CSV (no BOM) and JSON, and the notice Final export created.">
</p>

1. **Scan and enter the quantity**: read a barcode with the camera or from a photo (or type the item code) to open the
   line, enter the quantity and save. "Not counted" is never the same as 0.
2. **Review duplicates**: lines that share an item code are grouped side by side. Check whether they are different
   locations or a double count, then mark them reviewed. Nothing is deleted or added up automatically.
3. **Close, finalise and export the CSV**: close the count session, create the final export and download the
   Excel-friendly CSV. A finalised session is read-only, and every download is identical.

The demo also lets you import items from a CSV file (with a preview first) and edit items, categories, locations and
units.

<details>
<summary>Watch the walkthrough (CSV import → counting → differences and duplicates → final CSV)</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/demo-flow-en-static.svg">
  <img src="docs/images/demo-flow-en.svg" width="720" alt="Animated walkthrough with fictional data: import items from a CSV file, scan a barcode and enter the quantity, check differences and duplicate lines, then close the count and download the final CSV.">
</picture>

_In words: (1) import items from a CSV file after checking the preview, (2) scan or type an item code and enter the
quantity — "not counted" is never the same as 0, (3) check what is still not counted and the duplicate lines, (4) close
the count, create the final export and download the CSV._

</details>

## The demo and a real installation

| Aspect                                          | Live demo                            | Your own installation                           |
| ----------------------------------------------- | ------------------------------------ | ----------------------------------------------- |
| Getting started                                 | Open the link above (no account)     | Install it on a PC, your server or a cloud host |
| Data                                            | Fictional, kept in this browser only | Yours, in your own database                     |
| Counting, duplicate review, closing, CSV / JSON | Everything can be tried              | Everything                                      |
| CSV import of items, editing items and lists    | Can be tried                         | Yes                                             |
| Several people and devices at once              | — (this browser only)                | Yes (other devices update within seconds)       |
| First-run setup and sign-in, users, invitations | —                                    | Yes                                             |
| Changing your own name and password             | —                                    | Yes                                             |
| Audit-log tamper check, backups                 | —                                    | Yes                                             |

Features that need a server are listed in the demo but work only in a real installation.

## Run the demo on your own computer (about 5 minutes)

You can run the same demo locally. The live demo is the same demo built as static files on GitHub Pages, published
from `main` after CI passes.

You need [Node.js](https://nodejs.org/) 22.18 or newer (the LTS version is fine) and a terminal (Mac: "Terminal",
Windows: "PowerShell").

1. Download this repository (green **Code** button → **Download ZIP**, or `git clone`) and open a terminal in the folder.
2. Install: `corepack enable` and then `pnpm install` (if `corepack` is not found: `npm install -g pnpm`)
3. Start: `pnpm build` and then `pnpm start`, then open <http://localhost:3000/demo>

No account and no database: the guide on the dashboard leads you through **scan → quantity → duplicate check → close
and final CSV**.

## Install it for real

> **Status: version 0.1.0. Only the browser demo is online (GitHub Pages); the app itself is not deployed anywhere.**
> Every push runs CI: type check, lint, unit and database tests, the
> workflow on a real PostgreSQL 17 server, the Docker Compose stack and end-to-end tests in Chromium. What was tested and
> what was not (for example Safari on real devices): [docs/verification](docs/verification/README.md).

This repository has no deploy button; the live demo keeps its data in each visitor's browser and is not a shared
installation. Nothing is deployed for you; follow the steps for the option you choose.

### Use it with your team on one PC (about 15 minutes)

Copy `env.example` to `.env.local` (it already contains `DATABASE_URL=pglite:./data/inventory-hub`), run `pnpm build`
and `pnpm start`, open <http://localhost:3000> and enter the setup code printed in the terminal to create the
administrator. Step-by-step guide with screenshots: [docs/quickstart](docs/quickstart/README.md).

### Your own server with Docker Compose ([details](docs/deployment/self-hosting.md))

1. Install Docker (with Compose) on the server.
2. Copy `env.example` to `.env` and set `POSTGRES_PASSWORD` and `RUNTIME_DB_PASSWORD` (long, letters and digits only).
3. If GembaLoop is on the same host, set `APP_PORT=4000` in `.env` before starting to avoid its default port 3000. Use `http://localhost:4000` in step 5 and forward to `127.0.0.1:4000` from a host-based HTTPS proxy if used. This only changes where the host listens, not the container port or secure peer connection settings.
4. Run `docker compose up -d --build`.
5. Run `docker compose logs app` and copy the setup code. On the host, create the Inventory Hub administrator at `http://localhost:3000` when standalone or `http://localhost:4000` when paired with GembaLoop. In the paired setup, port 3000 belongs to GembaLoop.
6. The Compose port listens only on the host loopback. For other devices, use an HTTPS reverse proxy (for example Caddy); do not directly expose either app port. For a one-time remote setup, use a trusted HTTPS reverse proxy or an SSH local tunnel.

### A cloud host ([details](docs/deployment/cloud.md))

1. Create a PostgreSQL database and copy its direct connection string.
2. On a host that runs Node.js 22.18+, set `DATABASE_URL`, `PUBLIC_ORIGIN` and, behind the host's proxy, `TRUST_PROXY=true`.
3. Build with `pnpm install` and `pnpm build`, start with `pnpm start` (or use the `Dockerfile`).
4. Create the administrator with the setup code from the host's log.
5. Set up regular backups ([backup-restore.md](docs/deployment/backup-restore.md)).

### Costs

The software is free. You only pay for the place where it runs:

| Where it runs                                     | Cost per month (checked 2026-12-02)                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| A PC or NAS you already have (embedded database)  | 0 (electricity only)                                                      |
| Your own server with Docker (PostgreSQL included) | 0 (hardware and electricity)                                              |
| Free tier of a database host + a Node.js host     | 0 and up — free tiers sleep, have size limits and may forbid business use |

Details and the limits of each provider: [docs/deployment](docs/deployment/README.md) and
[cloud.md](docs/deployment/cloud.md). The embedded database suits one server and a small team; use PostgreSQL for
larger teams or important data. Quantities are whole numbers; one organisation per installation.

## What it does

It is not an ERP — just the stock-take, done well.

- **Count sessions**: open → closed → exported (final, read-only). Reopen before export; deleted sessions can be restored.
- **Fast entry** on iPad and phone: suggestions from the item list, +/− buttons, continuous entry. "Not counted" is never
  mixed up with 0.
- **Barcodes** with the camera or from a photo; typing is always possible. No cloud OCR.
- **Several people at once**: changes show up on other devices within seconds; conflicting edits are shown, never
  silently overwritten; double taps never create duplicates.
- **Items, categories, locations, units** editable on screen; **CSV import with a preview** (UTF-8 / Shift_JIS).
- **Exports**: CSV (Excel-friendly) or JSON from a frozen snapshot; every download is identical.
- **Roles** admin / worker / viewer, enforced by the server and the database. Tamper-evident **audit log**. **Backups**.
- Japanese / English, dark / light theme, installable as an app (PWA), accessible (WCAG AA checks).

## Your data

Your data stays in **your** database (a folder on your PC or your PostgreSQL). No telemetry, no calls to third parties
from the browser. Backups are files you keep yourself.

## Documentation

| Topic                                       |                                                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Quick start                                 | [docs/quickstart](docs/quickstart/README.md)                                                    |
| Using the app                               | [docs/user-guide](docs/user-guide/README.md)                                                    |
| Deployment, configuration, costs            | [docs/deployment](docs/deployment/README.md), [configuration](docs/deployment/configuration.md) |
| Customising (fields, colours, languages)    | [docs/customization](docs/customization/README.md)                                              |
| Working with AI assistants                  | [docs/ai-guide](docs/ai-guide/README.md)                                                        |
| Architecture, database, security, decisions | [docs/architecture](docs/architecture/README.md)                                                |
| Troubleshooting                             | [docs/troubleshooting](docs/troubleshooting/README.md)                                          |
| Verification results                        | [docs/verification](docs/verification/README.md)                                                |

## Development

```bash
pnpm typecheck && pnpm lint && pnpm test   # unit + database tests on a real PostgreSQL engine (PGlite)
pnpm test:e2e                              # Playwright end-to-end tests (builds first)
pnpm verify                                # everything, with a summary
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md). How the README screenshots are taken:
[docs/images/readme](docs/images/readme/README.md).

## Support, security, license

- Questions and bugs: the repository's issue tracker. Security reports: [SECURITY.md](SECURITY.md).
- License: **MIT** — see [LICENSE](LICENSE). Third-party components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

[demo]: https://syouya0618.github.io/inventory-hub-oss/demo/

### Optional Open Factory Link (read-only in both directions)

GembaLoop reads finalized Inventory Hub counts; this Inventory Hub candidate optionally reads GembaLoop’s explicitly shared improvement title, status and due date for a chosen location. Neither side edits the other system’s data. Administrators must configure the reverse link; it is off by default and absent from the browser demo. See [the private preview setup](docs/reverse-gemba-preview.md).
