# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Until 1.0.0, minor versions may contain breaking changes.

## [0.1.0] — Unreleased

First version (V1). "GembaLoop" is a working title; the name has not been cleared for trademark use. This version has not been deployed anywhere.

### Added

**Application**

- Home: today's completion rate, open, awaiting-review, recurring and overdue improvements, my tasks, floor map with zone states, recent improvements. Separate depth for workers and for leaders / administrators. A rate with a zero denominator is reported as "n/a".
- Daily work and rota: recurring tasks (daily, weekly, monthly, every N days), closed weekdays and per-day exceptions, closed-day policy (skip, move to next open day, run anyway), fair round-robin rotation with several assignees per turn, preview before saving, optional manual publishing, reassignment and swap with history, skip and reopen. Past days are closed. Occurrences are generated 42 days ahead by an idempotent in-process job; no external scheduler.
- Checklists: templates with immutable published versions, duplication and archiving; OK / NG / N/A, numeric limits and scores; required comment or photo on NG; version fixed at the start of a check; drafts, submission, corrections with revision history; NG items raise improvements automatically, deduplicated per check and item, and linked as recurrences.
- Corrective actions and improvements: open → in progress → awaiting review → done, with send-back and reopen; assignee, due date, priority, category; source-check link; before / after / evidence photos; comments; history; optional reviewer separation; board, list and detail views operable by keyboard.
- Floor map: maps with optional background image; zones as rectangles or polygons; move, reshape, zoom; zone state shown as text and symbol; printable QR labels that carry only a public zone address; in-app QR scanning where the browser supports it, otherwise code entry.
- Schedule: two-week rota, day / week / month calendar that also shows the due dates of open improvements, filters, per-task history.
- Photos and records: before / after comparison, inspection and task records, improvement plans and retrospectives.
- Reports: completion, missed work, NG findings, improvements, lead time and recurrences by period, zone and team; per-member figures for leaders and administrators only; CSV (UTF-8 with BOM, formula-injection safe) and JSON export; print layout for saving as PDF from the browser.
- Signage mode: read-only board for wall displays, paired with a short code, revocable, no photos, names hidden unless enabled, freshness derived from the data's age.
- Settings: organisation, users and teams, zones and team restrictions, notifications, language and theme, backup and restore with a transactional dry run, integration, audit log, help.
- In-app notifications for assignments, today's tasks, overdue items, review requests, NG findings and pending sign-ups.
- Japanese and English user interface; dark, light and system themes; installable web app.

**Platform**

- One operation registry shared by the server API (`POST /api/v1/ops/{name}`) and the in-browser demo (`/demo`, PGlite in IndexedDB, persona switcher, reset).
- PostgreSQL schema with a restricted application role, forced row-level security on every table, append-only audit and history tables, forward-only migrations with checksums. The server refuses to start when the migration role can neither bypass row-level security nor is a superuser.
- Gapless improvement numbers: a rolled-back request does not use up a number.
- Built-in authentication: first-run setup code, invite and reset links, optional self-registration with approval, scrypt password hashes, database sessions, same-origin and CSRF-token checks, database-backed rate limits, account lockout.
- Photos verified by content, re-encoded (EXIF and GPS removed), stored on a private volume or in the database, served only through an authenticated route as `private, no-store`: no new copy stays in a browser or proxy cache, so a deleted photo is `404` on the next request (copies stored or saved earlier cannot be recalled by the server).
- Limited offline support: three idempotent operations queue on the device and resend, with explicit conflict resolution. Queued records belong to the user who recorded them and are never sent under another name; signing out warns before discarding them. The service worker caches only static assets and the data-free app shell, never an API response or a photo; reloading while offline opens that shell, which reports that the server cannot be reached.
- Open Factory Link v1: provider endpoints (`/capabilities`, `/issues`) with hashed, revocable bearer tokens and a dedicated database role; consumer of Inventory Hub (`/capabilities`, `/locations`, `/items`, `/snapshots`, `/snapshots/{id}/lines`) through a request guard against server-side request forgery, with encrypted token storage, a 5-minute cache and stale-data marking; a refused token (401 / 403) or a lost `inventory:read` scope deletes the cached data, whether a screen's read or the connection test noticed it, and a read that was waiting for the peer while access was revoked stores and shows nothing; zone-to-location mappings; references on improvements; a deep link that never creates anything by being opened.
- Docker Compose stack (application, PostgreSQL, persistent volumes) with least-privilege database roles; non-root production image with a health check.
- Design-only extension points for V2 (AI assistance, IoT), not wired into the application.
- Documentation in English and Japanese; architecture decision records; design notes.

### Known limitations

- **Verification (2026-12-07, authoring machine).** 108 Vitest tests in 12 files pass on PGlite (on 2026-12-08, after the OFL-REV-01 fix: 118 tests in 13 files; 2 more run only on PostgreSQL and were not run). The eight end-to-end flows (server API loop, offline outbox, service worker cache contents and offline shell, demo loop, layout and accessibility sweep, scheduled check plus a real backup and restore through the settings screen, a backup restored into a second empty installation with the stored photo bytes compared, latency probe) passed when run through a Playwright browser driver against a production build with the sample-data profile on in-memory PGlite. The backup test also compares catalog permissions and per-user visibility after the restore; `pnpm test:postgres:local` and CI restore into a second, independent PostgreSQL cluster. **Not run:** backup and restore on PostgreSQL, the Playwright command-line suite (`pnpm test:e2e`, `pnpm test:visual`; visual baselines are not committed), the tests on real PostgreSQL (`pnpm test:postgres:local`) and the Docker Compose smoke test (`pnpm smoke:compose`). Run them on a normal machine or in CI before relying on a deployment.
- **Security review.** An independent read-only code review was done on 2026-12-07; its findings (1 P1, 4 P2) were fixed with regression tests in `tests/integration/regressions.test.ts`. A further defect (OFL-REV-01, 2026-12-08: the connection test marked a refused token as revoked but kept the cached Inventory Hub data, and a read in flight during a revocation could store its copy again) was fixed with regression tests in `tests/integration/revocation.test.ts`. No external audit or penetration test.
- A locked account answers `429` while an unknown login answers `401`, so logins can be probed and an account can be locked on purpose. Accepted for usability on small sites; bounded by rate limits.
- Inventory Hub fetches run inside the request's database transaction (bounded by a 5-second timeout and a 60-second back-off after a failure).
- **Integration status: UNVERIFIED.** The Inventory Hub integration is tested against shared fixtures. The full exchange between two running applications that the contract requires (both directions, including revocation) has not been performed.
- No offline sync. Reads, photos and checklist submission need the server.
- No push notifications, no e-mail. Invite and reset links are handed over by an administrator.
- No server-side PDF generator; PDF is produced by the browser's print function.
- No two-factor authentication, no single sign-on, and no administrator recovery command.
- No S3-compatible photo store; photos are files on a volume or rows in the database.
- No links into specific Inventory Hub records, because the shared contract defines no screen paths. The zone and improvement panels only offer an "Open Inventory Hub" link to the verified origin of the connection (the demo explains the link instead of opening anything).
- The in-app backup is limited to 300 MB of photos; larger sites use `pg_dump` and a copy of the photo volume. A backup restores only into the same schema version.
- The database owner role must be a superuser or have `BYPASSRLS`. Managed databases without such a role are not supported.
- Without a trusted reverse proxy, unauthenticated clients share one rate-limit allowance.
- Free hosting tiers and serverless platforms are untested; the in-process scheduler does not run while an instance is frozen.
- AI assistance and IoT are not implemented.
