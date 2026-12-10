# Inventory Hub integration

[日本語](inventory-hub.ja.md)

GembaLoop can read finalized count information from an Inventory Hub installation through **Open Factory Link v1**, a small REST contract shared by both projects. The contract text is [`contract/open-factory-link-v1.md`](../../contract/open-factory-link-v1.md); its OpenAPI form is [`contract/openapi.open-factory-link.json`](../../contract/openapi.open-factory-link.json).

The integration is optional. With it switched off, every GembaLoop feature works unchanged.

> **Verified pair: GembaLoop R3.2 documentation / unchanged R1 runtime and Inventory Hub OSS reverse-panel source SHA-256 `0fc7e0f6b74c7a588a6cf83d4f2e32b2ddc477ee9ee1ce31ce36f32513b8f43c`.** The two read-only API paths passed on isolated Linux ARM64 Docker Compose with separate PostgreSQL 17 databases, named HTTPS and synthetic data. Inventory Hub’s location panel passed a separate browser test with fictional peer responses. Earlier Inventory Hub OSS R4 has no reverse reader. No production rollout, public site, hardware/browser-matrix or two-way data synchronization is implied.

## What it does and does not do

| | |
|---|---|
| Inventory Hub owns | Items, storage locations and exported physical-count snapshots |
| GembaLoop owns | Zones, inspections and improvements |
| GembaLoop reads | Location and item names, exported snapshots and their lines |
| Inventory Hub reads (paired reverse-panel build only) | Short title, status and due date for improvements explicitly shared and linked to the selected active storage location |
| Never | Writing to the other system, a shared database, single sign-on, automatic matching by name, automatic "shortage" detection |

A counted quantity is a measurement taken at the time of the count. It is not live stock. `null` means "not counted" and `0` means "counted as zero"; the two are always shown differently.

These are two distinct reads. Neither application writes to the other, and neither needs the link to run.

## The two read-only flows

```mermaid
sequenceDiagram
  participant IH as Inventory Hub
  participant GL as GembaLoop
  Note over GL,IH: Consumer direction (GembaLoop reads counts)
  GL->>IH: GET /capabilities, /locations, /items, /snapshots, /snapshots/{id}/lines (Bearer token, scope inventory:read)
  IH-->>GL: JSON
  Note over GL,IH: Optional reverse-panel build (Inventory Hub reads shared improvements)
  IH->>GL: GET /capabilities, /issues (different bearer token, scope improvement:read)
  GL-->>IH: Shared fields only
```

All paths are under `/api/v1/integrations/open-factory`.

## Set-up

Three people may be involved: the server operator (environment), a GembaLoop administrator (settings) and the Inventory Hub administrator (the other side).

### 1. Operator: allow the peer origin

The server refuses to contact any origin that is not listed in its environment.

```sh
GL_INTEGRATION_ORIGINS=https://inventory.example.internal
# Only when that host name resolves to a private (LAN) address:
GL_INTEGRATION_PRIVATE_HOSTS=inventory.example.internal
```

Restart the app. See [Configuration](../guide/configuration.md).

### 2. Administrator: connect GembaLoop to Inventory Hub

1. In Inventory Hub, create a read token with the scope `inventory:read`.
2. In GembaLoop open Settings → Integrations.
3. Enter the **peer origin** (origin only: no path, query, fragment or credentials) and the **read token**. Optionally enter a separate origin for browser links; it must be on the allow-list too.
4. Press save, then run the connection test.

The test calls `/capabilities` and accepts the peer only when the product is `inventory-hub`, the contract version is 1, the token has the `inventory:read` scope, and the instance id is the expected one. On success the status becomes **Connected** and the peer instance id is shown.

If a *different* instance answers later (another environment or organisation), the test stops and asks for confirmation. After you confirm, existing mappings are shown as orphaned and must be re-created; nothing is carried over by name.

Changing the peer origin always requires entering the token again.

### Optional reverse reader: operator and administrators

1. Keep the verified count link configured so an administrator can attach a real location reference to a GembaLoop improvement. Explicitly choose **share title** only for safe titles; do not put names, private notes, key material or customer details in a shared title or fixture. Photos, user records and improvement details are not returned.
2. On GembaLoop, an administrator opens Settings → Integrations, issues a separate short-lived `improvement:read` token and notes **This installation’s id**. Use a protected channel and secret manager for the token. Never reuse the Inventory Hub `inventory:read` token or paste tokens into tickets, screenshots, logs, or demo guides.
3. The Inventory Hub operator configures `IH_GEMBA_READ_ORIGIN` (one exact named HTTPS origin, no path or trailing slash), `IH_GEMBA_READ_INSTANCE` (GembaLoop UUID), and `IH_GEMBA_READ_TOKEN` in private runtime settings, and restarts only that app. For this implementation the named peer must resolve to private RFC 1918 IPv4; use a certificate valid for that name and a trust chain approved for that install. For a private CA, mount the CA certificate securely and configure the Node process to trust it (for example `NODE_EXTRA_CA_CERTS`). Do not disable TLS verification or expose the service publicly just to make this link work.
4. In the matching Inventory Hub build, open Master data → Locations as an administrator, choose an active location, and load shared improvements. No operator-supplied keys are sent to the browser, and the panel is hidden if unconfigured or in demo mode.
5. Rotate one direction at a time: issue the same scoped token on its provider, update the reader, verify, then revoke the old token. Revoke immediately if a key is compromised. In the reverse viewer, the next read fails closed on revocation, wrong/untrusted peer or an outage; it returns no stale values. The panel clears previous values on reload or location change, and hides a successful one-time display after 30 seconds without polling. Ordinary counting and improvement work do not depend on the link.

This hardening adds GembaLoop migration 002: previous unbound provider tokens are revoked; verify the peer and confirm its displayed Inventory Hub installation ID when issuing a replacement. The token grants no access to other peer IDs; changing/disconnecting the peer or restoring a backup requires a new token. No new Inventory Hub migration or standalone user configuration is required. Use only synthetic sample data.

### 3. Leader or administrator: link zones to storage locations

Open a zone's page. In the **Physical count (Inventory Hub)** panel, choose a storage location and add it.

- A zone can be linked to several locations and a location to several zones.
- If the location is already linked to another zone, GembaLoop lists those zones and asks for confirmation.
- Links are listed under Settings → Integrations and can be removed there or on the zone page.

## What people see

### On a zone page

For the linked locations: the lines of the most recent exported snapshot (SKU, item name, counted quantity and unit), the snapshot name, when it was exported and when GembaLoop fetched it. At most 200 lines are shown. Lines that the snapshot does not tie to a location id are not shown on zone pages.

### On an improvement

In **Inventory Hub references**, anyone who may edit the improvement can attach a reference to a location or an item (the operations also accept a specific snapshot line). References are added by a person, recorded in the improvement's history, and removable. They never change anything in Inventory Hub.

The checkbox *Share the short title, status and due date with the connected Inventory Hub* controls visibility to the peer. An improvement is returned by `/issues` only when it has a reference to the asking instance **and** this box is ticked. Descriptions, comments, names and photos are never returned.

### GembaLoop deep-link contract

GembaLoop accepts this deep link. This paired Inventory Hub OSS does not generate the link from its screens:

```text
/app/integrations/inventory-hub/new-issue?instanceId=<inventory instance id>&locationId=<location id>&itemId=<item id>
```

`instanceId` is required, and at least one of `locationId` / `itemId`. After sign-in GembaLoop checks that the instance is the connected one and that the target exists, shows a form with the referenced target and candidate zones, and saves only when the person presses the register button. **Opening the link never creates anything.** A repeated submission does not create a duplicate.

### Links to Inventory Hub

The contract defines no screen paths inside Inventory Hub, so GembaLoop cannot deep-link to a specific record there. It stores an optional *origin for browser links* with the connection (it must be on the server allow-list too). While the connection is healthy, the count panel of a zone and the reference panel of an improvement show an **Open Inventory Hub** link to exactly that origin, in a new tab, where Inventory Hub's own login and permissions apply. Nothing but the origin is put into the URL. In the demo the button only explains this; no link to a real system is issued.

## Behaviour when things go wrong

Remote data is fetched when a screen needs it, never by background polling.

| Situation | What happens |
|---|---|
| Normal | Responses are cached for 5 minutes per connection and remote instance |
| Peer unreachable, slow, rate limiting (429) or sending an invalid response | A cached copy up to 24 hours old is shown, marked **Stale**. Without one, the panel shows that data is unavailable. Inspections and improvements keep working |
| Within 60 seconds of a failed fetch | The peer is not contacted again. The stale copy (or "unavailable") is shown straight away, so screens do not wait for a timeout on every view |
| Peer answers 401 or 403, to a screen's read or to the connection test | The cache is deleted, nothing is shown and the status becomes **Revoked** |
| The connection test finds that the token no longer has the `inventory:read` scope | The cache is deleted, nothing is shown and the status becomes **Failed** |
| Access is revoked, disconnected or changed while a request is still waiting for the peer | What that request fetched is neither stored nor shown |
| Origin removed from the allow-list | No request is made. A cached copy is shown as stale for up to 24 hours |
| Location deleted on the peer, or mapping belongs to another instance | The link is shown as **Orphaned**. It is never re-matched by name |
| Location inactive on the peer | Shown as **Inactive** |
| Disconnect (Settings → Integrations) | The stored token and the cache are deleted; mappings are kept and become active again when the same instance is reconnected |

## Safety of outbound requests

Implementation: `createSafeFetcher` in [`src/server/adapters.ts`](../../src/server/adapters.ts).

- The destination must be an origin from `GL_INTEGRATION_ORIGINS`. It is never free user input.
- https only. Plain http is accepted only to a loopback address and only with `GL_ALLOW_LOOPBACK_HTTP=1`.
- Every address the host name resolves to is classified. Private and loopback addresses are refused unless the host is listed in `GL_INTEGRATION_PRIVATE_HOSTS` (loopback is also allowed by `GL_ALLOW_LOOPBACK_HTTP=1`). Link-local addresses (`169.254.0.0/16`, `fe80::/10`) and cloud metadata addresses are always refused, even for listed hosts. IPv4-mapped IPv6 addresses are unwrapped before classification, in both their dotted and hexadecimal forms.
- The connection is pinned to the address that was checked, so a second DNS answer cannot redirect it.
- Redirects are not followed. Requests time out after 5 seconds. Responses larger than 1 MiB are rejected. At most 20 pages of 100 entries are read per list.
- The token is sent only in the `Authorization` header. It is stored encrypted with `GL_SECRET_KEY` and never reaches a browser.

Known limitation: the fetch runs inside the request's database transaction, so a request that waits for the peer holds a database connection. The 5-second timeout and the 60-second pause after a failure bound the effect.

## Safety of inbound requests

Implementation: [`src/server/provider.ts`](../../src/server/provider.ts).

- Every endpoint, including `/capabilities`, requires a bearer token. Unknown, expired and revoked tokens get `401`; a token without the scope gets `403`.
- Requests are limited to 120 per minute per token.
- Reads run in a dedicated database role. Row-level security lets that role see only improvements that have an external reference and have "share title" enabled, and only the references of those improvements. It cannot read checklist answers, histories, photos or users.
- Every successful read is written to the audit log.

See [HTTP API](../architecture/api.md#open-factory-link-provider) for request and response details.

## In the demo

In `/demo` the connection is a **mock**. It replays the shared fixtures inside the browser and makes no network request. The screens label it as a mock. It demonstrates the screens and rules, not connectivity.

## Local two-process verification

Use this separate loopback procedure with throw-away data to check only Inventory Hub → GembaLoop. It is not the named-HTTPS setup used in the R1 proof. Never use the loopback HTTP exception in production.

1. **Start Inventory Hub** on loopback, following its own documentation. Note its origin; this guide uses `http://localhost:4000` as an example.

2. **Start GembaLoop** outside Docker (inside a container, `localhost` would be the container itself), with a separate data directory:

   ```sh
   pnpm install
   pnpm build
   GL_DB=pglite \
   GL_DATA_DIR=./data/integration-test \
   GL_ALLOW_LOOPBACK_HTTP=1 \
   GL_INTEGRATION_ORIGINS=http://localhost:4000 \
   pnpm start
   ```

   Complete first-run setup at `http://localhost:3000/setup` with the code from the process output, then create one zone.

3. **Create an Inventory Hub reading token.** Use scope `inventory:read`. In GembaLoop, save `http://localhost:4000` and the token under Settings → Integrations, then run the connection test. Expected: *Connected* and the peer instance id.

4. **Link a zone to a location.** Open the zone page and add a location in the *Physical count* panel. Expected: lines of the latest exported snapshot; an uncounted line shows "Not counted", a zero shows `0`.

5. **Revoke the Inventory Hub token.** In GembaLoop run the connection test, or wait until the cache is older than 5 minutes. Expect *Revoked* and no inventory count data. If a recent peer fetch failed, allow another 60 seconds before retrying.

6. **Record the result.** Keep the date, both versions and observations. To verify the separate reverse path, use the named-HTTPS operator setup above and only fictional records; this loopback walkthrough does not test it.

## Related documents

- [HTTP API](../architecture/api.md)
- [Security model](../architecture/security.md)
- [Troubleshooting](../operations/troubleshooting.md)
- [ADR 0005 — Open Factory Link integration](../adr/0005-open-factory-link-integration.md)
