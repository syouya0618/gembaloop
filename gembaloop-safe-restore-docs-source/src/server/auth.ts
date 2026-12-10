import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { randomToken, sha256Hex } from '@/core/crypto';
import { SYSTEM, type Db, type Queryable } from '@/core/db';
import type { Actor, Role } from '@/core/domain/rules';
import { AppError, badState, invalid } from '@/core/errors';

// ------------------------------------------------------------------ passwords (scrypt, no external service)
const N = 32768;
const R = 8;
const P = 1;
const KEYLEN = 32;

export const passwordSchema = z.string().min(10, 'Use at least 10 characters').max(200);

const scryptAsync = (password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, KEYLEN, { N: n, r, p, maxmem: 128 * n * r * 2 }, (e, key) => (e ? reject(e) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !n || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const key = await scryptAsync(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// A fixed dummy hash keeps the timing of "unknown user" close to "wrong password".
const DUMMY = hashPassword('gemba-loop-dummy-password');

export async function setPasswordFor(db: Db, userId: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  await db.tx(SYSTEM, (q) => upsertCredential(q, userId, hash));
}

async function upsertCredential(q: Queryable, userId: string, hash: string): Promise<void> {
  await q.query(
    `insert into gl.credentials (user_id, password_hash) values ($1, $2)
     on conflict (user_id) do update set password_hash = excluded.password_hash, failed_count = 0, locked_until = null, updated_at = now()`,
    [userId, hash],
  );
}

// ------------------------------------------------------------------ rate limiting (fixed window, stored in the database)
/** Returns the seconds to wait when the bucket is exhausted, otherwise null. Works across restarts and processes. */
export async function rateLimit(db: Db, bucket: string, limit: number, windowSeconds: number): Promise<number | null> {
  return db.tx(SYSTEM, async (q) => {
    const row = (
      await q.query<{ count: number; wait: number }>(
        `insert into gl.rate_limits (bucket, count, reset_at) values ($1, 1, now() + make_interval(secs => $2))
         on conflict (bucket) do update set
           count = case when gl.rate_limits.reset_at < now() then 1 else gl.rate_limits.count + 1 end,
           reset_at = case when gl.rate_limits.reset_at < now() then now() + make_interval(secs => $2) else gl.rate_limits.reset_at end
         returning count, ceil(extract(epoch from (reset_at - now())))::int as wait`,
        [bucket.slice(0, 200), windowSeconds],
      )
    )[0];
    return row && Number(row.count) > limit ? Math.max(1, Number(row.wait)) : null;
  });
}

export async function enforceRate(db: Db, bucket: string, limit: number, windowSeconds: number): Promise<void> {
  const wait = await rateLimit(db, bucket, limit, windowSeconds);
  if (wait !== null) throw new AppError('RATE_LIMITED', 'Too many requests; try again later', { retryAfter: wait });
}

// ------------------------------------------------------------------ sessions
export const SESSION_TTL_DAYS = 14;
const SESSION_RE = /^[A-Za-z0-9_-]{43}$/;

export interface Session {
  token: string;
  actor: Actor;
}

export const csrfToken = (secret: string, sessionToken: string): string => createHmac('sha256', secret).update(`csrf:${sessionToken}`).digest('base64url');

export function csrfMatches(secret: string, sessionToken: string, presented: string | null): boolean {
  if (!presented) return false;
  const a = Buffer.from(csrfToken(secret, sessionToken));
  const b = Buffer.from(presented);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function createSession(q: Queryable, userId: string, userAgent: string | null): Promise<string> {
  const token = randomToken();
  await q.query(`insert into gl.sessions (id_hash, user_id, expires_at, user_agent) values ($1, $2, now() + make_interval(days => $3), $4)`, [await sha256Hex(token), userId, SESSION_TTL_DAYS, userAgent?.slice(0, 200) ?? null]);
  return token;
}

/** Resolves a session cookie. The account must still be active: disabling a user takes effect on the next request. */
export async function resolveSession(db: Db, token: string | undefined): Promise<Actor | null> {
  if (!token || !SESSION_RE.test(token)) return null;
  const hash = await sha256Hex(token);
  return db.tx(SYSTEM, async (q) => {
    const row = (
      await q.query<{ id: string; role: Role; name: string; stale: boolean }>(
        `select u.id, u.role, u.name, (s.last_seen_at < now() - interval '10 minutes') as stale
           from gl.sessions s join gl.users u on u.id = s.user_id
          where s.id_hash = $1 and s.expires_at > now() and u.status = 'active'`,
        [hash],
      )
    )[0];
    if (!row) return null;
    // Sliding expiry, written at most every 10 minutes.
    if (row.stale) await q.query(`update gl.sessions set last_seen_at = now(), expires_at = now() + make_interval(days => $2) where id_hash = $1`, [hash, SESSION_TTL_DAYS]);
    return { id: row.id, role: row.role, name: row.name };
  });
}

export async function destroySession(db: Db, token: string | undefined): Promise<void> {
  if (!token || !SESSION_RE.test(token)) return;
  const hash = await sha256Hex(token);
  await db.tx(SYSTEM, (q) => q.query(`delete from gl.sessions where id_hash = $1`, [hash]).then(() => undefined));
}

// ------------------------------------------------------------------ flows
const zLogin = z.string().trim().toLowerCase().min(3).max(200);
const zName = z.string().trim().min(1).max(80);

async function systemAudit(q: Queryable, action: string, userId: string | null, detail: Record<string, unknown> = {}): Promise<void> {
  await q.query(`insert into gl.audit_log (actor_id, actor_role, action, target_type, target_id, detail) values ($1, 'system', $2, 'user', $3, $4::text::jsonb)`, [userId, action, userId, JSON.stringify(detail)]);
}

export const loginInput = z.strictObject({ login: zLogin, password: z.string().min(1).max(200) });

export async function login(db: Db, input: z.infer<typeof loginInput>, userAgent: string | null): Promise<Session> {
  const fail = new AppError('UNAUTHORIZED', 'Login or password is incorrect');
  const found = await db.tx(SYSTEM, async (q) =>
    (
      await q.query<{ id: string; role: Role; name: string; status: string; password_hash: string | null; locked: boolean }>(
        `select u.id, u.role, u.name, u.status, c.password_hash, coalesce(c.locked_until > now(), false) as locked
           from gl.users u left join gl.credentials c on c.user_id = u.id where lower(u.login) = $1`,
        [input.login],
      )
    )[0],
  );
  const ok = await verifyPassword(input.password, found?.password_hash ?? (await DUMMY));
  if (!found || !found.password_hash) throw fail;
  if (found.locked) throw new AppError('RATE_LIMITED', 'This account is temporarily locked after repeated failures', { retryAfter: 900 });
  if (!ok) {
    await db.tx(SYSTEM, async (q) => {
      await q.query(`update gl.credentials set failed_count = failed_count + 1, locked_until = case when failed_count + 1 >= 8 then now() + interval '15 minutes' else locked_until end where user_id = $1`, [found.id]);
      await systemAudit(q, 'auth.login_failed', found.id);
    });
    throw fail;
  }
  if (found.status === 'pending') throw new AppError('FORBIDDEN', 'This account is waiting for approval by an administrator', { reason: 'pending' });
  if (found.status !== 'active') throw fail;
  const token = await db.tx(SYSTEM, async (q) => {
    await q.query(`update gl.credentials set failed_count = 0, locked_until = null where user_id = $1`, [found.id]);
    await systemAudit(q, 'auth.login', found.id);
    return createSession(q, found.id, userAgent);
  });
  return { token, actor: { id: found.id, role: found.role, name: found.name } };
}

export const setupInput = z.strictObject({ code: z.string().trim().min(8).max(64), orgName: z.string().trim().min(1).max(120), login: zLogin, name: zName, password: passwordSchema });

/** First run only: creates the first administrator after checking the one-time setup code from the server log / env. */
export async function setup(db: Db, input: z.infer<typeof setupInput>, userAgent: string | null): Promise<Session> {
  const hash = await hashPassword(input.password);
  const codeHash = await sha256Hex(`setup:${input.code.toUpperCase()}`);
  const altHash = await sha256Hex(`setup:${input.code}`);
  return db.tx(SYSTEM, async (q) => {
    const org = (await q.query<{ setup_completed_at: string | null }>(`select setup_completed_at from gl.org for update`))[0];
    const users = (await q.query(`select 1 from gl.users limit 1`)).length;
    if (!org || org.setup_completed_at || users > 0) throw badState('Setup has already been completed');
    const tok = (await q.query<{ id: string }>(`select id from gl.auth_tokens where kind = 'setup' and token_hash in ($1, $2) and expires_at > now() and used_at is null`, [codeHash, altHash]))[0];
    if (!tok) throw new AppError('FORBIDDEN', 'The setup code is not valid');
    const user = (await q.query<{ id: string }>(`insert into gl.users (login, name, role, status) values ($1, $2, 'admin', 'active') returning id`, [input.login, input.name]))[0] as { id: string };
    await upsertCredential(q, user.id, hash);
    await q.query(`update gl.org set name = $1, setup_completed_at = now(), version = version + 1`, [input.orgName]);
    await q.query(`delete from gl.auth_tokens where kind = 'setup'`);
    await systemAudit(q, 'auth.setup', user.id);
    return { token: await createSession(q, user.id, userAgent), actor: { id: user.id, role: 'admin' as const, name: input.name } };
  });
}

export const tokenInput = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: passwordSchema, name: zName.optional() });

/** Accepts an invite (activates the pending account) or a reset link. Tokens are single use. */
export async function redeemToken(db: Db, kind: 'invite' | 'reset', input: z.infer<typeof tokenInput>): Promise<{ login: string }> {
  const hash = await hashPassword(input.password);
  const tokenHash = await sha256Hex(input.token);
  return db.tx(SYSTEM, async (q) => {
    const row = (
      await q.query<{ id: string; user_id: string; login: string; status: string }>(
        `select t.id, t.user_id, u.login, u.status from gl.auth_tokens t join gl.users u on u.id = t.user_id
          where t.kind = $1 and t.token_hash = $2 and t.used_at is null and t.expires_at > now() for update of t`,
        [kind, tokenHash],
      )
    )[0];
    if (!row || row.status === 'disabled') throw new AppError('FORBIDDEN', 'This link is invalid or has expired');
    await upsertCredential(q, row.user_id, hash);
    if (kind === 'invite') await q.query(`update gl.users set status = 'active', name = coalesce($2, name), version = version + 1 where id = $1`, [row.user_id, input.name ?? null]);
    await q.query(`update gl.auth_tokens set used_at = now() where id = $1`, [row.id]);
    // A password change signs every existing session out.
    await q.query(`delete from gl.sessions where user_id = $1`, [row.user_id]);
    await systemAudit(q, kind === 'invite' ? 'auth.invite_accepted' : 'auth.password_reset', row.user_id);
    return { login: row.login };
  });
}

export const signupInput = z.strictObject({ login: zLogin, name: zName, password: passwordSchema });

/** Self-registration (off by default). Creates a *pending* viewer; an administrator must approve and assign a role. */
export async function signup(db: Db, input: z.infer<typeof signupInput>): Promise<{ pending: true }> {
  const hash = await hashPassword(input.password);
  return db.tx(SYSTEM, async (q) => {
    const org = (await q.query<{ signup_enabled: boolean }>(`select signup_enabled from gl.org`))[0];
    if (!org?.signup_enabled) throw new AppError('FORBIDDEN', 'Self-registration is disabled');
    const dup = (await q.query(`select 1 from gl.users where lower(login) = $1`, [input.login])).length > 0;
    // Same answer whether or not the login exists, so the form cannot be used to enumerate accounts.
    if (!dup) {
      const user = (await q.query<{ id: string }>(`insert into gl.users (login, name, role, status) values ($1, $2, 'viewer', 'pending') returning id`, [input.login, input.name]))[0] as { id: string };
      await upsertCredential(q, user.id, hash);
      await systemAudit(q, 'auth.signup', user.id);
      await q.query(
        `insert into gl.notifications (user_id, kind, payload, link, dedupe_key)
         select u.id, 'signup_pending', jsonb_build_object('name', $1::text), '/settings/users', 'signup:' || $2::text from gl.users u where u.role = 'admin' and u.status = 'active'
         on conflict (user_id, dedupe_key) do nothing`,
        [input.name, user.id],
      );
    }
    return { pending: true as const };
  });
}

export const changePasswordInput = z.strictObject({ current: z.string().min(1).max(200), next: passwordSchema });

export async function changePassword(db: Db, actor: Actor, keepToken: string, input: z.infer<typeof changePasswordInput>): Promise<void> {
  const cur = await db.tx(SYSTEM, async (q) => (await q.query<{ password_hash: string }>(`select password_hash from gl.credentials where user_id = $1`, [actor.id]))[0]);
  if (!cur || !(await verifyPassword(input.current, cur.password_hash))) throw invalid('The current password is incorrect');
  const hash = await hashPassword(input.next);
  const keep = await sha256Hex(keepToken);
  await db.tx(SYSTEM, async (q) => {
    await upsertCredential(q, actor.id, hash);
    await q.query(`delete from gl.sessions where user_id = $1 and id_hash <> $2`, [actor.id, keep]);
    await systemAudit(q, 'auth.password_changed', actor.id);
  });
}

export async function authState(db: Db): Promise<{ needsSetup: boolean; signupEnabled: boolean; orgName: string; defaultLocale: 'ja' | 'en' }> {
  return db.tx(SYSTEM, async (q) => {
    const org = (await q.query<{ name: string; signup_enabled: boolean; setup_completed_at: string | null; default_locale: 'ja' | 'en' }>(`select name, signup_enabled, setup_completed_at, default_locale from gl.org`))[0];
    return { needsSetup: !org?.setup_completed_at, signupEnabled: Boolean(org?.signup_enabled), orgName: org?.name ?? 'GembaLoop', defaultLocale: org?.default_locale ?? 'ja' };
  });
}
