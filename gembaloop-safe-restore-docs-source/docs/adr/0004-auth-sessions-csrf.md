# ADR 0004 — Built-in accounts, database sessions and double CSRF protection

> **日本語要約:** 認証は外部サービスに頼らずアプリ内で完結させます。最初の管理者は、サーバーのログに出るセットアップコードで作成します。招待・パスワード再設定は、管理者が発行した 1 回限りのリンクを本人に直接渡す方式で、メール送信サービスは不要です。パスワードは scrypt、セッションはデータベースに保存したランダムトークン（Cookie は HttpOnly・SameSite=Lax）です。CSRF は「同一オリジンの確認」と「セッションに紐づくトークンのヘッダー」の二重で防ぎます。二要素認証と SSO は V1 にはありません。

- Status: Accepted
- Scope: `src/server/auth.ts`, `src/server/http.ts`, `src/server/runtime.ts`, `src/app/api/v1/auth`, `src/client/http-port.ts`

## Context

The product must run on a PC or NAS without any paid or cloud service. That rules out a hosted identity provider and an e-mail service for invitations and password resets. It must still support first-run setup, invitation, approval, disabling and password reset, and resist CSRF, brute force and account enumeration.

## Decision

**Accounts**

1. First run: the server issues a setup code (random, or `GL_SETUP_CODE`), stores only its hash, and prints the random one to the log. `/setup` creates the first administrator once. A new code is issued at every start until setup is complete.
2. Administrators create accounts by **invite link** and reset passwords by **reset link**. The link is shown once and handed over by the administrator. Tokens are 256-bit random values stored as SHA-256, single use, with an expiry (invite 7 days, reset 24 hours). Issuing a new link revokes every earlier link of that user.
3. Self-registration is off by default. When enabled it creates a pending viewer that an administrator must approve.
4. Passwords are hashed with scrypt from Node's standard library; no native password-hashing dependency is needed.
5. Repeated failures lock an account for 15 minutes. Rate limits are fixed-window counters stored in the database.

**Sessions**

6. A session is a random token in an `HttpOnly`, `SameSite=Lax` cookie; the database stores its SHA-256. Expiry slides (14 days), written at most every 10 minutes.
7. Each request re-reads the user and requires status `active`, so disabling an account needs no session sweep.

**CSRF**

8. Layer 1: state-changing requests must be same-origin (`Sec-Fetch-Site`, then `Origin` against the configured public origin and the request host).
9. Layer 2: they must carry `X-GL-CSRF`, an HMAC of the session token keyed with `GL_SECRET_KEY`. Nothing extra is stored; the token is recomputed on each request.
10. All application operations are `POST` and require both layers, including read-only ones.

## Consequences

- No e-mail service, identity provider or external dependency is needed to operate accounts.
- An administrator must pass links to people through a channel they trust. A lost password always involves an administrator.
- Sessions can be revoked server-side (delete the row); a stolen database copy does not contain usable session or invite tokens.
- Changing `GL_SECRET_KEY` changes every CSRF token; the browser client fetches a new one automatically. Sessions themselves do not depend on the key.
- Without a trusted proxy the server cannot tell unauthenticated clients apart, so they share one rate-limit bucket. Behind a trusted proxy the key is the last `X-Forwarded-For` entry, the one the proxy itself appended.
- **Accepted trade-off:** a locked account answers `429` while an unknown login answers `401`. Logins can therefore be probed, and a known account can be locked on purpose for 15 minutes. A clear "locked" answer was preferred for small sites; per-login and per-client rate limits bound the abuse, and an administrator can lift a lock with a reset link.
- There is no two-factor authentication, single sign-on or password-strength meter in V1. The minimum is 10 characters.
- Signage displays and the provider API deliberately do not use user sessions; they have their own credentials and database roles.

## Alternatives considered

- **A hosted identity provider or OAuth sign-in.** Rejected: requires an external service and network access.
- **E-mail based invitation and reset.** Rejected: requires an e-mail service many small sites do not have.
- **Stateless signed tokens (JWT) for sessions.** Rejected: revocation and "disable takes effect immediately" are simpler with a session table.
- **CSRF by `SameSite` cookie alone.** Rejected: defence in depth is cheap here, and the explicit header also blocks cross-site form posts from older browsers.
