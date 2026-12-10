# ADR 0005 — Read-only integration through the shared Open Factory Link contract

> **日本語要約:** Inventory Hub との連携は、両プロジェクトで同一内容を保持する固定契約「Open Factory Link v1」（`contract/`）に従う、サーバー間の読み取り専用 REST（GET のみ）です。契約は Zod スキーマとして実装し、プロバイダー・コンシューマー・OpenAPI 生成で同じ定義を使います。外向き通信は環境変数の許可リストにあるオリジンだけに限定し、SSRF 対策を施します。相手の障害が日常業務を止めないよう、取得は画面表示時のみで、キャッシュと「古い情報」表示を備えます。両方向の読み取り API を対応する Inventory Hub OSS パネル版と Docker Compose で検証しました。旧 Inventory Hub OSS R4 は逆方向を読めません。

- Status: Accepted. Both read-only API directions verified with the matching Inventory Hub OSS reverse-panel build. Earlier IH R4 remains one-way.
- Scope: `contract/*`, `src/core/contract/*`, `src/core/ops/integration.ts`, `src/server/provider.ts`, `src/server/adapters.ts` (`createSafeFetcher`), `src/core/adapters.ts` (fixtures)

## Context

GembaLoop and Inventory Hub are independent open-source products developed separately. Inventory Hub is the source of truth for items, locations and physical counts; GembaLoop for zones, inspections and improvements. Users benefit from seeing counts next to a zone and improvements next to a storage location, but neither product may depend on the other being installed, reachable or correct.

The two projects agreed on a fixed contract document and fixtures. A change that breaks compatibility must not be made on one side only.

## Decision

1. **The contract files are verbatim and checksummed.** `contract/open-factory-link-v1.md` and `contract/fixtures.json` are kept byte-identical to the agreed version; `pnpm check:docs` compares them against `contract/CHECKSUMS.sha256`.
2. **One executable definition.** `src/core/contract/open-factory-link.ts` expresses the contract as Zod schemas. The provider routes, the consumer, and the OpenAPI generator all import it. Unknown response fields are ignored; a missing or mistyped required field invalidates the whole response.
3. **Read-only, server-to-server, GET only.** Browsers never call the other system. Neither side writes to the other.
4. **Provider side.** Bearer tokens created by an administrator, shown once, stored hashed, with expiry and revocation. Requests run in an `integration` database role. Row-level security exposes only improvements that have an explicit external reference *and* whose short title a person chose to share.
5. **Consumer side.** The peer origin must be on a server-side allow-list (`GL_INTEGRATION_ORIGINS`). The fetcher refuses private and loopback addresses unless explicitly allowed, refuses link-local and metadata addresses in every case, pins the connection to the vetted address, follows no redirects, and bounds time and size. The peer token is encrypted at rest.
6. **Identity by instance id.** Each installation has a random UUID. Mappings store the remote instance id; a different instance answering requires explicit confirmation and never inherits mappings by name.
7. **Outages must not stop daily work.** Remote data is fetched on view, cached for 5 minutes, shown as stale for up to 24 hours on communication failure, and dropped on authorisation failure. After a failed fetch the peer is not contacted again for 60 seconds. Integration operations report failures in their result instead of throwing.
8. **Explicit human links only.** Zone-to-location mappings and improvement references are created by a person, are auditable and removable. Nothing is matched by name; no shortage is inferred from quantities.
9. **The demo uses a mock** that replays the shared fixtures in the browser and says so on screen.

## Consequences

- Either product works fully without the other.
- A contract change is a coordinated change: document, fixtures, checksums, schemas and generated OpenAPI move together, on both sides.
- Because the contract defines no screen paths in Inventory Hub, GembaLoop cannot deep-link to a record there.
- There is no push, webhook or background polling, so data on screen can be up to 5 minutes old by design.
- Known limitation: the outbound fetch runs inside the request's database transaction, so a waiting request holds a database connection. The 5-second timeout and the 60-second back-off bound the effect.
- The paired reverse-panel run verified both read directions over named HTTPS with separate PostgreSQL 17 databases and synthetic data, including revocation. The panel browser test used fixture responses; no cross-app write or synchronization is supported.

## Alternatives considered

- **A shared database or shared sign-on.** Rejected by the contract: the products stay independent.
- **Write access (create counts or tasks in the other system).** Rejected for V1: a read-only link cannot corrupt the other system.
- **Webhooks or scheduled sync.** Rejected: needs inbound reachability or a scheduler, and adds failure modes with little benefit at this scale.
- **Letting an administrator type any URL.** Rejected: server-side request forgery risk; the operator's allow-list is the boundary.
