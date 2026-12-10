# ADR 0001 — One operation registry shared by the server and the in-browser demo

> **日本語要約:** 業務上の操作はすべて `src/core/ops` の 1 つのレジストリに定義し、サーバー（`POST /api/v1/ops/{name}`）とブラウザ内デモ（`/demo`）が同じ定義を実行します。デモは、PostgreSQL を WebAssembly 化した PGlite をブラウザ内で動かし、本番と同じマイグレーション・同じ RLS・同じ入力検証を通ります。これにより「デモと本番で業務ルールが食い違う」ことを構造的に防ぎます。代償として、`src/core` はサーバー専用・ブラウザ専用のモジュールを import できません（ESLint で強制）。

- Status: Accepted
- Scope: `src/core/ops`, `src/core/domain`, `src/client/port.ts`, `src/client/http-port.ts`, `src/client/demo-port.ts`

## Context

The product must ship a `/demo` that needs no account, keeps its data in the browser, and still behaves like the real application, including permissions. A demo written as a separate mock would drift: every feature would need to be implemented twice, and the demo would quietly stop matching production.

## Decision

1. Every business action is an **operation**: a name, the roles allowed to call it, a strict Zod input schema, a `mutation` flag and a handler. All operations live in one registry (`ops` in `src/core/ops/index.ts`).
2. `runOp` is the only way to execute one. It checks the role, validates the input, opens a transaction with the caller's row-level-security context, runs the handler and writes the audit entry for mutations.
3. The server exposes the registry at `POST /api/v1/ops/{name}`. It adds only transport concerns: session, CSRF, rate limit, error mapping.
4. `/demo` calls `runOp` directly in the browser against PGlite (PostgreSQL compiled to WebAssembly) persisted in IndexedDB. The database is created by the same migration, so the same constraints and RLS policies apply. A persona switcher replaces sign-in.
5. Screens talk to a `Port` interface with two implementations, `HttpPort` and `DemoPort`. Screens do not know which one they use. Both shells render the same `Screens` component.
6. `src/core` is runtime-neutral. An ESLint rule forbids importing `node:*`, `pg`, `sharp`, `next/*`, `react`, `@/server/*` or `@/client/*` there. Environment-specific work (file storage, image processing, outbound HTTP, secrets) is injected through the `Env` ports in `src/core/ops/kit.ts`.

## Consequences

- A new operation used from a screen exists in the demo without extra work, with identical validation, authorisation and audit.
- The synthetic sample data is created through the same operations, so it cannot bypass a rule.
- Integration tests run the registry against PGlite in-process, and can run against real PostgreSQL with the same code.
- The demo downloads the PGlite WebAssembly runtime (served from the same origin) and the Content-Security-Policy must allow `'wasm-unsafe-eval'`.
- Anything that needs a server cannot exist in the demo and must be labelled as a difference: sign-in, invite and reset links, display pairing, real integration traffic. Photos are re-encoded by a canvas instead of `sharp`.
- The demo allows one tab at a time, because two tabs writing the same IndexedDB-backed database would corrupt it.
- All operations use `POST`, including reads. HTTP caching of reads is given up in exchange for one uniform, CSRF-protected surface.

## Alternatives considered

- **A hand-written mock API for the demo.** Rejected: guaranteed drift and double maintenance.
- **A hosted demo server with shared sample data.** Rejected: needs a deployment, cannot be reset per visitor, and sends visitor input to a server.
- **REST resources per entity.** Rejected for V1: the demo would have needed a second implementation of every route.
