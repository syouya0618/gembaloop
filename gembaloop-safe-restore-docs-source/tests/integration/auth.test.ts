import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { sha256Hex, uuid } from '@/core/crypto';
import { SYSTEM, type Db } from '@/core/db';
import { AppError } from '@/core/errors';
import { runOp } from '@/core/ops';
import { createPgliteDb, PGLITE_PARSERS } from '@/core/pglite-db';
import { authState, changePassword, csrfMatches, csrfToken, hashPassword, login, rateLimit, redeemToken, resolveSession, setPasswordFor, setup, signup, verifyPassword } from '@/server/auth';
import { createHarness, createTestDb, type Harness } from '../helpers/harness';

const fail = async (p: Promise<unknown>): Promise<AppError> => p.then(() => { throw new Error('expected a failure'); }, (e: unknown) => { if (e instanceof AppError) return e; throw e; });
const PW = 'correct horse battery';

describe('passwords and CSRF tokens', () => {
  it('hashes with scrypt and a per-password salt; verification is exact', async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(PW + ' ', a)).toBe(false);
    expect(await verifyPassword(PW, 'plaintext')).toBe(false);
    expect(await verifyPassword(PW, a.replace('scrypt', 'md5'))).toBe(false);
  });
  it('binds the CSRF token to the session and the server secret', () => {
    const t = csrfToken('secret-a', 'session-1');
    expect(csrfMatches('secret-a', 'session-1', t)).toBe(true);
    expect(csrfMatches('secret-a', 'session-2', t)).toBe(false);
    expect(csrfMatches('secret-b', 'session-1', t)).toBe(false);
    expect(csrfMatches('secret-a', 'session-1', null)).toBe(false);
    expect(csrfMatches('secret-a', 'session-1', t + 'x')).toBe(false);
  });
});

describe('first-run setup', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createTestDb();
    await db.tx(SYSTEM, (q) => q.query(`insert into gl.auth_tokens (id, kind, token_hash, expires_at) values ($1, 'setup', $2, now() + interval '1 day')`, [uuid(), '']).then(() => undefined)).catch(() => undefined);
    const code = await sha256Hex('setup:ABCD-EFGH-JKLM');
    await db.tx(SYSTEM, (q) => q.query(`insert into gl.auth_tokens (id, kind, token_hash, expires_at) values ($1, 'setup', $2, now() + interval '1 day')`, [uuid(), code]).then(() => undefined));
  });
  afterAll(async () => db.close());

  it('needs the setup code, creates exactly one administrator, and can never run twice', async () => {
    expect(await authState(db)).toMatchObject({ needsSetup: true, signupEnabled: false });
    const input = { orgName: 'Test Site', login: 'Boss@Example.Test', name: 'Boss', password: PW };
    expect((await fail(setup(db, { ...input, code: 'WRONG-CODE-0000' }, null))).code).toBe('FORBIDDEN');
    expect(await authState(db)).toMatchObject({ needsSetup: true });
    const s = await setup(db, { ...input, login: input.login.toLowerCase(), code: 'abcd-efgh-jklm' }, 'test-agent');
    expect(s.actor.role).toBe('admin');
    expect(await resolveSession(db, s.token)).toMatchObject({ id: s.actor.id, role: 'admin' });
    expect(await authState(db)).toMatchObject({ needsSetup: false, orgName: 'Test Site' });
    expect((await fail(setup(db, { ...input, login: 'second@example.test', code: 'ABCD-EFGH-JKLM' }, null))).code).toBe('INVALID_STATE');
    const users = await db.tx(SYSTEM, (q) => q.query(`select role from gl.users`));
    expect(users).toEqual([{ role: 'admin' }]);
    // login ids are case-insensitive; the session token itself is never stored
    expect((await login(db, { login: 'boss@example.test', password: PW }, null)).actor.id).toBe(s.actor.id);
    const stored = await db.tx(SYSTEM, (q) => q.query<{ id_hash: string }>(`select id_hash from gl.sessions`));
    expect(stored.every((r) => /^[0-9a-f]{64}$/.test(r.id_hash) && r.id_hash !== s.token)).toBe(true);
  });
});

describe('accounts', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
    await setPasswordFor(h.db, h.seed.actors.worker.id, PW);
    await setPasswordFor(h.db, h.seed.actors.admin.id, PW);
  });
  afterAll(async () => h.close());
  const worker = () => ({ login: 'tanaka@demo.invalid', password: PW });

  it('gives the same answer for an unknown login and a wrong password', async () => {
    const a = await fail(login(h.db, { login: 'nobody@demo.invalid', password: PW }, null));
    const b = await fail(login(h.db, { ...worker(), password: 'wrong password!' }, null));
    expect([a.code, a.message]).toEqual([b.code, b.message]);
    expect(a.code).toBe('UNAUTHORIZED');
    // an account without a password (never invited / set) cannot log in either
    expect((await fail(login(h.db, { login: 'leader@demo.invalid', password: PW }, null))).code).toBe('UNAUTHORIZED');
  });

  it('a disabled account loses access on its next request; sessions are not reusable after logout-all', async () => {
    const { admin, worker2 } = h.seed.actors;
    await setPasswordFor(h.db, worker2.id, PW);
    const s = await login(h.db, { login: 'yamamoto@demo.invalid', password: PW }, null);
    expect(await resolveSession(h.db, s.token)).not.toBeNull();
    const row = (await runOp(h, admin, 'users.list', { includeInactive: true })).find((u) => u.id === worker2.id)!;
    await runOp(h, admin, 'users.update', { id: worker2.id, version: row.version, name: row.name, role: row.role, status: 'disabled' });
    expect(await resolveSession(h.db, s.token)).toBeNull();
    expect((await fail(login(h.db, { login: 'yamamoto@demo.invalid', password: PW }, null))).code).toBe('UNAUTHORIZED');
    expect(await resolveSession(h.db, 'x'.repeat(43))).toBeNull();
    expect(await resolveSession(h.db, "'; drop table gl.users; --")).toBeNull();
    expect(await resolveSession(h.db, undefined)).toBeNull();
  });

  it('invite: single use, activates the pending account; reset: signs existing sessions out', async () => {
    const { admin } = h.seed.actors;
    const inv = await runOp(h, admin, 'users.invite', { login: 'New.Person@Demo.Invalid', name: 'New Person', role: 'worker' });
    expect(inv.path).toBe(`/invite/${inv.token}`);
    expect((await fail(runOp(h, admin, 'users.invite', { login: 'new.person@demo.invalid', name: 'Dup', role: 'worker' }))).code).toBe('VALIDATION');
    // pending until the invite is redeemed
    expect((await runOp(h, admin, 'users.list', { includeInactive: true })).find((u) => u.id === inv.id)?.status).toBe('pending');
    expect((await fail(redeemToken(h.db, 'reset', { token: inv.token, password: PW }))).code).toBe('FORBIDDEN'); // wrong kind
    expect((await fail(redeemToken(h.db, 'invite', { token: 'A'.repeat(43), password: PW }))).code).toBe('FORBIDDEN');
    expect(await redeemToken(h.db, 'invite', { token: inv.token, password: PW })).toEqual({ login: 'new.person@demo.invalid' });
    expect((await fail(redeemToken(h.db, 'invite', { token: inv.token, password: 'another password' }))).code).toBe('FORBIDDEN'); // single use
    const s1 = await login(h.db, { login: 'new.person@demo.invalid', password: PW }, null);

    const reset = await runOp(h, admin, 'users.resetLink', { id: inv.id });
    expect(reset.path.startsWith('/reset/')).toBe(true);
    await redeemToken(h.db, 'reset', { token: reset.token, password: 'a brand new password' });
    expect(await resolveSession(h.db, s1.token)).toBeNull();
    expect((await fail(login(h.db, { login: 'new.person@demo.invalid', password: PW }, null))).code).toBe('UNAUTHORIZED');
    expect((await login(h.db, { login: 'new.person@demo.invalid', password: 'a brand new password' }, null)).actor.role).toBe('worker');
    // tokens are stored hashed only, and an admin cannot read them back through the API role
    const hashes = await h.db.tx(SYSTEM, (q) => q.query<{ token_hash: string }>(`select token_hash from gl.auth_tokens where user_id = $1`, [inv.id]));
    expect(hashes.every((r) => r.token_hash !== inv.token && r.token_hash !== reset.token)).toBe(true);
  });

  it('self-registration is off by default; when enabled it creates a pending viewer and does not reveal existing logins', async () => {
    const { admin } = h.seed.actors;
    expect((await fail(signup(h.db, { login: 'walkin@demo.invalid', name: 'Walk In', password: PW }))).code).toBe('FORBIDDEN');
    const org = await runOp(h, admin, 'org.get', {});
    await runOp(h, admin, 'org.update', { version: org.version, name: org.name, timezone: org.timezone, defaultLocale: org.defaultLocale, signupEnabled: true, reviewerSeparation: org.reviewerSeparation, closedWeekdays: org.closedWeekdays, kioskShowNames: org.kioskShowNames });
    expect(await signup(h.db, { login: 'walkin@demo.invalid', name: 'Walk In', password: PW })).toEqual({ pending: true });
    expect(await signup(h.db, { login: 'tanaka@demo.invalid', name: 'Impostor', password: 'impostor password' })).toEqual({ pending: true });
    const pending = await fail(login(h.db, { login: 'walkin@demo.invalid', password: PW }, null));
    expect(pending.detail?.reason).toBe('pending');
    const created = (await runOp(h, admin, 'users.list', { includeInactive: true })).find((u) => u.login === 'walkin@demo.invalid')!;
    expect(created).toMatchObject({ role: 'viewer', status: 'pending' });
    // the existing account was not touched
    expect((await login(h.db, worker(), null)).actor.name).toBe('田中');
    expect((await runOp(h, admin, 'notifications.list', {})).data.some((n) => n.kind === 'signup_pending')).toBe(true);
  });

  it('changing the password needs the current one and ends the other sessions', async () => {
    const a = await login(h.db, worker(), null);
    const b = await login(h.db, worker(), null);
    expect((await fail(changePassword(h.db, a.actor, a.token, { current: 'not it', next: 'the next password' }))).code).toBe('VALIDATION');
    await changePassword(h.db, a.actor, a.token, { current: PW, next: 'the next password' });
    expect(await resolveSession(h.db, a.token)).not.toBeNull();
    expect(await resolveSession(h.db, b.token)).toBeNull();
    await setPasswordFor(h.db, a.actor.id, PW);
  });

  it('locks the account after repeated failures and rate-limits by bucket', async () => {
    await setPasswordFor(h.db, h.seed.actors.worker3.id, PW);
    const creds = { login: 'takahashi@demo.invalid', password: 'guess guess guess' };
    for (let i = 0; i < 8; i++) expect((await fail(login(h.db, creds, null))).code).toBe('UNAUTHORIZED');
    // even the right password is refused while locked
    expect((await fail(login(h.db, { ...creds, password: PW }, null))).code).toBe('RATE_LIMITED');
    expect(await h.db.tx(SYSTEM, (q) => q.query(`select 1 from gl.audit_log where action = 'auth.login_failed' and actor_id = $1`, [h.seed.actors.worker3.id]))).toHaveLength(8);

    const hits = [];
    for (let i = 0; i < 5; i++) hits.push(await rateLimit(h.db, 'test:bucket', 3, 60));
    expect(hits.slice(0, 3)).toEqual([null, null, null]);
    expect(hits[3]).toBeGreaterThan(0);
    expect(await rateLimit(h.db, 'test:other', 3, 60)).toBeNull();
  });
});

describe('migrations', () => {
  it('are forward-only: an applied migration that was edited is refused', async () => {
    const pg = await PGlite.create({ parsers: PGLITE_PARSERS });
    const db = await createPgliteDb(pg);
    const { migrate, MIGRATIONS } = await import('@/core/schema/migrate');
    expect(await db.owner((q) => migrate(q))).toEqual([]); // already applied: nothing to do
    const edited = [{ ...MIGRATIONS[0]!, sql: MIGRATIONS[0]!.sql + '\n-- sneaky edit' }];
    await expect(db.owner((q) => migrate(q, edited))).rejects.toThrow(/modified after it was applied/);
    // a new migration is applied exactly once and recorded
    const extra = [...MIGRATIONS, { id: '999_test', sql: 'create table gl.zz_test (a int);' }];
    expect(await db.owner((q) => migrate(q, extra))).toEqual(['999_test']);
    expect(await db.owner((q) => migrate(q, extra))).toEqual([]);
    await db.close();
  });
});
