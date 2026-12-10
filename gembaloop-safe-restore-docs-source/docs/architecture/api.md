# HTTP API

[日本語](api.ja.md)

GembaLoop has one application API surface and a small number of special-purpose endpoints. Everything lives under `/api/v1`.

| Area | Endpoint | Authentication |
|---|---|---|
| Application operations | `POST /api/v1/ops/{name}` | Session cookie + CSRF header |
| Authentication | `GET /api/v1/auth/state`, `POST /api/v1/auth/{action}` | Depends on the action |
| Photos | `POST /api/v1/attachments`, `GET /api/v1/attachments/{id}` | Session cookie (+ CSRF for upload) |
| Backup | `POST /api/v1/backup` | Session cookie + CSRF, admin only |
| Signage | `GET /api/v1/kiosk/board`, `POST /api/v1/kiosk/pair`, `POST /api/v1/kiosk/unpair` | Device cookie / pairing code |
| Health | `GET /api/v1/health` | None |
| Open Factory Link provider | `GET /api/v1/integrations/open-factory/capabilities`, `GET /api/v1/integrations/open-factory/issues` | Bearer token |

`GET /q/{code}` is not an API: it is the target of printed QR labels and only redirects to `/app/zones/qr/{CODE}`.

In the examples below, replace `<session cookie>`, `<csrf token>` and similar placeholders with real values. The examples assume the app is reachable at `http://localhost:3000`.

## Application operations

Every screen action is an *operation* from the shared registry in [`src/core/ops/index.ts`](../../src/core/ops/index.ts). The HTTP route (`src/app/api/v1/ops/[name]/route.ts`) and the in-browser demo execute the same definitions.

The machine-readable catalogue of all operations — name, query or mutation, allowed roles and the JSON Schema of the input — is generated from the registry into [`docs/api/operations.json`](../api/operations.json). Regenerate it with `pnpm openapi`; `pnpm test` fails when it is stale.

### Request

- Method is always `POST`, for queries as well as mutations.
- Body: JSON matching the operation's input schema. Inputs are strict: unknown properties are rejected. An empty body is treated as `{}`. The body limit is 1 MiB, enforced while the body is read.
- Required: the `gl_session` cookie, the `X-GL-CSRF` header, and a same-origin request (see [Authentication and CSRF](#authentication-and-csrf)).

### Response envelope

Success:

```json
{ "data": { "…": "operation result" } }
```

Failure:

```json
{ "error": { "code": "CONFLICT", "message": "improvement was changed by someone else", "detail": { "currentVersion": 4 }, "requestId": "…" } }
```

Every response carries `Cache-Control: no-store` and an `X-Request-Id` header. The same id is written to the audit log entry of a mutation.

### Example

```sh
curl -X POST 'http://localhost:3000/api/v1/ops/improvements.list' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -H 'X-GL-CSRF: <csrf token>' \
  -b 'gl_session=<session cookie>' \
  -d '{"page":1,"pageSize":25,"overdueOnly":true}'
```

### Behaviour shared by all operations

- An unknown operation name returns `404 NOT_FOUND`.
- The caller's role must be in the operation's `roles` list, otherwise `403 FORBIDDEN`.
- Input is validated with Zod; a failure returns `400 VALIDATION` with up to 10 `detail.issues` (`path`, `message`).
- Each operation runs in one database transaction under the caller's RLS context.
- Every mutation writes an audit log entry in the same transaction.
- Updates carry the `version` the client last read. A stale version returns `409 CONFLICT` with `detail.currentVersion`.
- Creates that can be retried accept a `clientRequestId`; repeating the request returns the existing record instead of creating a second one.
- Each signed-in user is limited to 900 requests per 60 seconds across the API.

## Error codes

| Code | HTTP status | Meaning |
|---|---|---|
| `UNAUTHORIZED` | 401 | No valid session (or wrong login/password) |
| `FORBIDDEN` | 403 | Role not allowed, CSRF or origin check failed, or the database policy refused the row |
| `NOT_FOUND` | 404 | Unknown operation, or a record that does not exist or is not visible to the caller |
| `VALIDATION` | 400 | Input rejected (schema, size, or a data constraint) |
| `CONFLICT` | 409 | Optimistic-concurrency failure or duplicate record |
| `INVALID_STATE` | 422 | The request is well-formed but not possible in the current state |
| `RATE_LIMITED` | 429 | Too many requests; a `Retry-After` header is sent when the wait is known |
| `UPSTREAM` | 502 | Reserved. No endpoint returns it in V1: integration failures are reported inside the result of the `inventory.*` operations |
| `OFFLINE` | 503 | Produced by the browser client when the server cannot be reached; the server never sends it |
| `INTERNAL` | 500 | Unexpected error. Details are logged on the server with the request id, never returned |

## Authentication and CSRF

Sessions are cookie based. There is no API-key access to the application operations.

| Step | What happens |
|---|---|
| Sign in | `POST /api/v1/auth/login` sets the `gl_session` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` when `GL_PUBLIC_ORIGIN` is https, 14 days sliding) and returns a CSRF token |
| Later page loads | `GET /api/v1/auth/state` returns the CSRF token for the current session |
| State-changing request | Must be same-origin (checked from `Sec-Fetch-Site` and `Origin`) **and** carry `X-GL-CSRF: <csrf token>` |

The CSRF token is an HMAC of the session token keyed with `GL_SECRET_KEY`. A request without an `Origin` header (a non-browser client such as curl) passes the origin check but still needs the CSRF header.

### `GET /api/v1/auth/state`

Public. Returns what the sign-in screens need.

```sh
curl 'http://localhost:3000/api/v1/auth/state' -b 'gl_session=<session cookie>'
```

```json
{ "data": { "needsSetup": false, "signupEnabled": false, "orgName": "…", "defaultLocale": "ja", "authenticated": true, "csrf": "<csrf token>" } }
```

`csrf` is `null` when there is no valid session.

### `POST /api/v1/auth/{action}`

All actions require a same-origin request and accept at most 4096 bytes of JSON.

| Action | Body | Notes |
|---|---|---|
| `login` | `login`, `password` | Sets the session cookie. Returns `user` and `csrf` |
| `setup` | `code`, `orgName`, `login`, `name`, `password` | First run only. `422` once setup is complete, `403` for a wrong code |
| `invite` | `token`, `password`, optional `name` | Activates an invited account. Single use |
| `reset` | `token`, `password` | Sets a new password and signs out every session of that user. Single use |
| `signup` | `login`, `name`, `password` | Only when self-registration is enabled; creates a pending viewer account |
| `logout` | *(empty)* | Deletes the session, clears the cookie, sends `Clear-Site-Data: "cache", "storage"` |
| `password` | `current`, `next` | Requires session + CSRF. Signs out the user's other sessions |

Passwords must be 10 to 200 characters.

```sh
curl -X POST 'http://localhost:3000/api/v1/auth/login' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -c cookies.txt \
  -d '{"login":"<login>","password":"<password>"}'
```

Rate limits: 30 requests per 5 minutes per client and action for the unauthenticated actions, 10 login attempts per 5 minutes per login name, 8 password changes per 10 minutes per user. After 8 consecutive wrong passwords an account is locked for 15 minutes (`429`, `Retry-After: 900`). The client is identified by the last `X-Forwarded-For` entry (the one your proxy appended) only when `GL_TRUST_PROXY=1`; otherwise all unauthenticated clients share one bucket.

A locked account answers `429` and an unknown login answers `401`. This difference is an accepted trade-off; see [Security model](security.md#known-limitations-and-accepted-trade-offs).

## Photos

### `POST /api/v1/attachments`

`multipart/form-data` with the fields below. Requires session + CSRF. Returns `201` with the attachment row.

| Field | Values |
|---|---|
| `ownerType` | `inspection`, `improvement` or `map` |
| `ownerId` | UUID of the owning record |
| `kind` | `evidence` (default), `before`, `after`, `background` |
| `itemKey` | Optional checklist item key (inspection photos) |
| `file` | JPEG, PNG or WebP, at most 10 MB |

The server checks the real type from the file's magic bytes, re-encodes the image (which removes EXIF and GPS data) and stores it privately. Limits: 20 photos per inspection or improvement, 60 uploads per 10 minutes per user. Inspection photos must be `evidence`; a map accepts only `background`. The request must declare `Content-Length` (curl and browsers do); an upload without it is rejected with `400`.

```sh
curl -X POST 'http://localhost:3000/api/v1/attachments' \
  -H 'Origin: http://localhost:3000' \
  -H 'X-GL-CSRF: <csrf token>' \
  -b 'gl_session=<session cookie>' \
  -F 'ownerType=improvement' -F 'ownerId=<improvement id>' -F 'kind=before' \
  -F 'file=@photo.jpg'
```

### `GET /api/v1/attachments/{id}`

Returns the image bytes. Requires a session; row-level security decides whether the caller may see the zone the photo belongs to (otherwise `404`). The response is `Cache-Control: private, no-store` with a sandboxing `Content-Security-Policy`: browsers and proxies must not keep a copy, so a deleted photo, or one whose zone the caller can no longer see, is `404` on the next request. Error responses are `no-store` as well.

```sh
curl 'http://localhost:3000/api/v1/attachments/<attachment id>' -b 'gl_session=<session cookie>' -o photo.jpg
```

Photos are deleted with the `attachments.delete` operation.

## Backup

### `POST /api/v1/backup`

Admin only, session + CSRF, 20 requests per 10 minutes. The request body may be up to 450 MiB.

| Body | Result |
|---|---|
| `{"action":"export"}` | The backup document (see [Backup and restore](../operations/backup-restore.md)) |
| `{"action":"restore","dryRun":true,"data":<backup>}` | A report of what a restore would do; nothing changes |
| `{"action":"restore","dryRun":false,"confirm":"RESTORE","data":<backup>}` | Replaces all data |

`dryRun` defaults to `true`. Export, dry run and restore are written to the audit log.

```sh
curl -X POST 'http://localhost:3000/api/v1/backup' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -H 'X-GL-CSRF: <csrf token>' \
  -b 'gl_session=<session cookie>' \
  -d '{"action":"export"}' -o backup.json
```

The downloaded file is wrapped in the `{"data": …}` envelope; the backup document that restore expects is the value of `data`. The Settings screen handles this for you.

## Signage (kiosk)

A display is paired with a short code and then holds its own device cookie (`gl_kiosk`, `HttpOnly`, `SameSite=Strict`, 180 days). It never has a user session.

| Endpoint | Notes |
|---|---|
| `POST /api/v1/kiosk/pair` | Body `{"code":"<8-character code>"}`. The code comes from the `kiosk.pair` operation, is valid for 10 minutes and can be used once. 10 attempts per 10 minutes per client |
| `GET /api/v1/kiosk/board` | Board data for a paired display, read in the `kiosk` database role. 30 requests per minute per device. `401` when not paired or revoked |
| `POST /api/v1/kiosk/unpair` | Revokes the device and clears its cookie |

```sh
curl -X POST 'http://localhost:3000/api/v1/kiosk/pair' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -c kiosk-cookies.txt \
  -d '{"code":"<pairing code>"}'
```

## Health

### `GET /api/v1/health`

Returns `200 {"status":"ok"}` when the database answers, otherwise `503 {"status":"unavailable"}`. Used by the Docker health check. It reveals nothing else.

```sh
curl 'http://localhost:3000/api/v1/health'
```

## Open Factory Link provider

GembaLoop exposes two read-only provider endpoints for Open Factory Link contract compatibility, as defined by the shared contract ([`contract/open-factory-link-v1.md`](../../contract/open-factory-link-v1.md)). The paired Inventory Hub OSS reverse-panel build consumes these endpoints on an explicit administrator read; earlier Inventory Hub OSS R4 does not. The generated OpenAPI 3.1 document is [`contract/openapi.open-factory-link.json`](../../contract/openapi.open-factory-link.json).

| Endpoint | Result |
|---|---|
| `GET /api/v1/integrations/open-factory/capabilities` | `{"data":{"product":"gemba-loop","contractVersion":1,"instanceId":"<uuid>","scopes":["improvement:read"]}}` |
| `GET /api/v1/integrations/open-factory/issues?inventoryInstanceId=<uuid>&locationId=<id>&itemId=<id>&page=1&pageSize=50` | A page of shared improvements |

- Authentication: `Authorization: Bearer glp_<token>`, also for `capabilities`. Tokens are created in Settings (operation `apiTokens.create`), shown once, stored as a SHA-256 hash, and can expire or be revoked.
- Scope: `improvement:read`.
- `/issues` requires `inventoryInstanceId` and at least one of `locationId` / `itemId` (both = AND). `pageSize` is at most 100. Unknown query parameters are rejected with `400`.
- Only improvements that carry an explicit external reference to that instance **and** have "share title" enabled are returned. Each item has `id`, `title`, `status`, `dueDate`, `updatedAt`, `zoneId`, `locationId`, `itemId`; ordered by `updatedAt` descending, then `id`.
- Rate limit: 120 requests per minute per token (and 120 per minute for requests with an unknown token).
- Errors follow the contract: `{"error":{"code":"UNAUTHORIZED","message":"Authentication required","requestId":"…"}}` with codes `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `RATE_LIMITED`, `INTERNAL`.
- Every successful read is written to the audit log as `integration.read`.

```sh
curl 'http://localhost:3000/api/v1/integrations/open-factory/issues?inventoryInstanceId=<inventory instance id>&locationId=<location id>' \
  -H 'Authorization: Bearer glp_<token>' \
  -H 'Accept: application/json'
```

See [Inventory Hub integration](../integration/inventory-hub.md) for the consumer side and the set-up procedure.

## Related documents

- [Architecture overview](overview.md)
- [Security model](security.md)
- [Database](database.md)
