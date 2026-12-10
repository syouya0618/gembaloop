# ADR 0001 — Plain PostgreSQL instead of the Supabase platform stack

## Context

Next.js + Supabase (Postgres, Auth, Realtime) was the _first candidate_ considered. Requirements that weigh against
depending on the full Supabase stack:

- **Verifiability.** The acceptance gate requires real database, auth, concurrency, backup/restore and restart tests.
  A local Supabase stack needs Docker with ~10 containers (GoTrue, Realtime, Kong, PostgREST…). In the build
  environment Docker was not available, so a Supabase-based design could not have been verified at all.
- **Self-hosting for non-engineers.** A self-hosted Supabase is heavy to operate; the target users (workshops,
  small warehouses without IT staff) need something that runs as "PostgreSQL + one app" or even "one app".
- **Portability and cost.** Any PostgreSQL works: a free tier at Supabase or Neon, a VPS, a NAS, or the bundled
  Docker container.

## Decision

- The app talks to PostgreSQL directly (driver `pg`), via a tiny `Database` interface (`src/server/db/types.ts`).
- Authentication, invitations and sessions are implemented in the app + database (ADR 0004).
- Near-real-time updates use a polled revision counter (ADR 0005), not Supabase Realtime.
- Supabase remains a supported **Postgres provider** (use its connection string); nothing Supabase-specific is required.
- All tables live in the dedicated schema `ih`, which REST layers such as PostgREST do not expose by default.

## Consequences

- Pro: Fully testable locally (PGlite, ADR 0003) and in CI against a real PostgreSQL 17 service.
- Pro: Smaller attack surface (no public data API); one place to enforce authorization (ADR 0002).
- Con: No push-based realtime; updates appear within ~4 s (polling).
- Con: Social login / e-mail magic links are not built in (can be added; see docs/customization).
