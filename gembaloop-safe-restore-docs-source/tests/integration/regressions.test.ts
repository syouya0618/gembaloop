/**
 * Regression tests for defects found in the independent security review (2026-12-07).
 * Each test fails on the code as it was before the fix.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureFetcher } from '@/core/adapters';
import { SYSTEM } from '@/core/db';
import { floorScene } from '@/core/demo/png';
import { AppError } from '@/core/errors';
import { runOp, withCtx } from '@/core/ops';
import { FAILURE_BACKOFF_MS } from '@/core/ops/integration';
import { addAttachment, readAttachment } from '@/core/ops/records';
import { redeemToken } from '@/server/auth';
import { createHarness, type Harness } from '../helpers/harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ withIntegration: true });
});
afterAll(async () => h.close());

const fail = async (p: Promise<unknown>): Promise<AppError> => p.then(() => { throw new Error('expected a failure'); }, (e: unknown) => { if (e instanceof AppError) return e; throw e; });
const PW = 'a sufficiently long password';

describe('one-time links', () => {
  it('reissuing a link invalidates the earlier one (a leaked old link must stop working)', async () => {
    const { admin } = h.seed.actors;
    const inv = await runOp(h, admin, 'users.invite', { login: 'reissue@demo.invalid', name: 'Reissue', role: 'admin' });
    const second = await runOp(h, admin, 'users.resetLink', { id: inv.id }); // still pending → a fresh invite link
    expect(second.path.startsWith('/invite/')).toBe(true);
    expect(second.token).not.toBe(inv.token);
    expect((await fail(redeemToken(h.db, 'invite', { token: inv.token, password: PW }))).code).toBe('FORBIDDEN');
    expect(await h.db.tx(SYSTEM, (q) => q.query(`select 1 from gl.auth_tokens where user_id = $1`, [inv.id]))).toHaveLength(1);
    expect(await redeemToken(h.db, 'invite', { token: second.token, password: PW })).toEqual({ login: 'reissue@demo.invalid' });

    // same for password-reset links
    const r1 = await runOp(h, admin, 'users.resetLink', { id: inv.id });
    const r2 = await runOp(h, admin, 'users.resetLink', { id: inv.id });
    expect((await fail(redeemToken(h.db, 'reset', { token: r1.token, password: PW }))).code).toBe('FORBIDDEN');
    expect(await redeemToken(h.db, 'reset', { token: r2.token, password: PW })).toEqual({ login: 'reissue@demo.invalid' });
    // only admins may revoke; the helper cannot be used by other roles
    const state = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => String((e as { code?: string }).code));
    expect(await state(h.db.tx({ role: 'leader', userId: h.seed.actors.leader.id }, (q) => q.query(`select gl.revoke_user_tokens($1::uuid)`, [inv.id])))).toBe('42501');
  });
});

describe('break-glass account recovery', () => {
  it('the documented SQL (run as the database owner) yields a working one-time reset link', async () => {
    // docs/operations/troubleshooting.md, "Every administrator is locked out": the operator generates a 43-character
    // URL-safe token and inserts its SHA-256 for the administrator's login. This is that statement, verbatim.
    const token = randomBytes(32).toString('base64url'); // Synthetic, fresh for this test's isolated database.
    expect(token).toHaveLength(43);
    await h.db.owner((q) =>
      q.query(
        `insert into gl.auth_tokens (id, kind, token_hash, user_id, expires_at)
         select gen_random_uuid(), 'reset', encode(sha256(convert_to($1, 'UTF8')), 'hex'), u.id, now() + interval '1 hour'
           from gl.users u where lower(u.login) = lower($2)`,
        [token, 'admin@demo.invalid'],
      ),
    );
    expect(await redeemToken(h.db, 'reset', { token, password: PW })).toEqual({ login: 'admin@demo.invalid' });
    expect((await fail(redeemToken(h.db, 'reset', { token, password: PW }))).code).toBe('FORBIDDEN'); // single use
  });
});

describe('integration secret rotation', () => {
  it('a token encrypted with a previous GL_SECRET_KEY is reported as "not connected", not as a server error', async () => {
    const { admin, worker } = h.seed.actors;
    const { createSecretBox } = await import('@/core/crypto');
    const foreign = await createSecretBox('another-installation-key-material-0123456789').encrypt('some-token');
    const original = (await h.db.tx(SYSTEM, (q) => q.query<{ token_enc: string }>(`select token_enc from gl.connections`)))[0]!.token_enc;
    await h.db.tx(SYSTEM, async (q) => {
      await q.query(`update gl.connections set token_enc = $1`, [foreign]);
      await q.query(`delete from gl.remote_cache`);
    });
    try {
      expect(await runOp(h, worker, 'inventory.catalog', {})).toMatchObject({ data: null, error: 'not_connected' });
      expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'not_connected' });
      // daily work is unaffected
      expect((await runOp(h, worker, 'home.summary', {})).zones.length).toBeGreaterThan(0);
    } finally {
      await h.db.tx(SYSTEM, async (q) => {
        await q.query(`update gl.connections set token_enc = $1, status = 'connected', last_error = null, last_checked_at = null`, [original]);
      });
    }
  });
});

describe('report export', () => {
  it('honours the team filter, like the on-screen summary', async () => {
    const { admin } = h.seed.actors;
    const today = (await runOp(h, admin, 'session.me', {})).today;
    const teams = await runOp(h, admin, 'teams.list', {});
    const logistics = teams.find((t) => t.name === '物流チーム')!; // only 高橋
    const make = teams.find((t) => t.name === '製造チーム')!; // 鈴木, 田中, 山本
    const range = { from: `${today.slice(0, 8)}01`, to: today, dataset: 'tasks' as const, format: 'json' as const };
    const rows = async (teamId?: string) => (JSON.parse((await runOp(h, admin, 'reports.export', { ...range, teamId })).content) as { rows: { assignees: string | null }[] }).rows;
    const all = await rows();
    const onlyLogistics = await rows(logistics.id);
    const onlyMake = await rows(make.id);
    expect(onlyLogistics.length).toBeGreaterThan(0);
    expect(onlyLogistics.length).toBeLessThan(all.length);
    expect(onlyLogistics.every((r) => (r.assignees ?? '').includes('高橋'))).toBe(true);
    expect(onlyMake.some((r) => !(r.assignees ?? '').includes('高橋'))).toBe(true);
  });
});

describe('schedule', () => {
  it('a leader can run the reconciliation (notifications for other people do not trip row-level security)', async () => {
    const r = await runOp(h, h.seed.actors.leader, 'schedule.reconcile', {});
    expect(r.created).toBe(0);
    expect(r.notified).toBeGreaterThan(0);
    // and it stays idempotent: the same notifications are not duplicated
    const before = Number((await h.db.tx(SYSTEM, (q) => q.query<{ n: number }>(`select count(*)::int as n from gl.notifications`)))[0]?.n);
    await runOp(h, h.seed.actors.leader, 'schedule.reconcile', {});
    expect(Number((await h.db.tx(SYSTEM, (q) => q.query<{ n: number }>(`select count(*)::int as n from gl.notifications`)))[0]?.n)).toBe(before);
  });

  it('starting a task that already has a checklist resumes it instead of detaching it', async () => {
    const { worker, worker2 } = h.seed.actors;
    const today = (await runOp(h, worker, 'session.me', {})).today;
    const task = (await runOp(h, worker, 'occurrences.list', { from: today, to: today })).find((o) => o.templateId && o.status === 'planned' && !o.inspectionId);
    expect(task, 'sample data must contain an open checklist task today').toBeDefined();
    const a = await runOp(h, worker, 'inspections.start', { occurrenceId: task!.id, clientRequestId: 'regress-start-0001' });
    const b = await runOp(h, worker2, 'inspections.start', { occurrenceId: task!.id, clientRequestId: 'regress-start-0002' });
    expect(b).toEqual({ id: a.id, resumed: true });
    expect((await runOp(h, worker, 'occurrences.get', { id: task!.id })).occurrence.inspectionId).toBe(a.id);
    expect(await h.db.tx(SYSTEM, (q) => q.query(`select 1 from gl.inspections where client_request_id = 'regress-start-0002'`))).toEqual([]);
  });
});

describe('photos follow their record', () => {
  it('moving an improvement into a team-restricted zone removes access for people outside that team (and back)', async () => {
    const { admin, worker, worker3 } = h.seed.actors; // worker3 is in the team that owns B-03
    const imp = await runOp(h, admin, 'improvements.create', { title: 'moves between zones', zoneId: h.seed.zoneIds['A-01'] as string, clientRequestId: 'regress-zone-0001' });
    const att = await withCtx(h, admin, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'evidence', bytes: floorScene(0.2, 5, 24, 18), mime: 'image/png' }));
    expect((await withCtx(h, worker, (c) => readAttachment(c, att.id))).mime).toBe('image/png');

    const move = async (zoneId: string) => {
      const cur = (await runOp(h, admin, 'improvements.get', { id: imp.id })).improvement;
      await runOp(h, admin, 'improvements.update', { id: imp.id, version: cur.version, title: cur.title, description: '', priority: cur.priority, category: cur.category, zoneId, assigneeId: null, dueDate: null, shareTitle: false, actionTaken: '' });
    };
    await move(h.seed.zoneIds['B-03'] as string);
    expect((await fail(withCtx(h, worker, (c) => readAttachment(c, att.id)))).code).toBe('NOT_FOUND');
    expect((await withCtx(h, worker3, (c) => readAttachment(c, att.id))).mime).toBe('image/png');
    await move(h.seed.zoneIds['A-01'] as string);
    expect((await withCtx(h, worker, (c) => readAttachment(c, att.id))).mime).toBe('image/png');
  });
});

describe('narrow machine contexts', () => {
  const as = <T = unknown>(role: 'kiosk' | 'integration', sql: string) => h.db.tx({ role, userId: null }, (q) => q.query<T>(sql));
  it('the signage context cannot read free text of inspections or task histories', async () => {
    expect((await h.db.tx(SYSTEM, (q) => q.query(`select 1 from gl.inspection_answers limit 1`))).length).toBe(1);
    expect(await as('kiosk', `select comment from gl.inspection_answers`)).toEqual([]);
    expect(await as('kiosk', `select reason from gl.inspection_revisions`)).toEqual([]);
    expect(await as('kiosk', `select detail from gl.occurrence_events`)).toEqual([]);
    expect(await as('kiosk', `select label from gl.improvement_refs`)).toEqual([]);
  });
  it('the integration context sees references of shared improvements only', async () => {
    const { worker } = h.seed.actors;
    const hidden = await runOp(h, worker, 'improvements.create', { title: 'not shared', assigneeId: worker.id, clientRequestId: 'regress-ref-0001' });
    await runOp(h, worker, 'refs.add', { improvementId: hidden.id, locationId: 'loc-a01' });
    const refs = await as<{ improvement_id: string }>('integration', `select improvement_id from gl.improvement_refs`);
    expect(refs.length).toBeGreaterThan(0); // the seeded, shared one
    expect(refs.some((r) => r.improvement_id === hidden.id)).toBe(false);
  });
});

describe('integration back-off', () => {
  it('after a failed fetch the peer is not contacted again for a minute; the stale copy is served meanwhile', async () => {
    const { worker } = h.seed.actors;
    await runOp(h, worker, 'inventory.catalog', {});
    await h.db.tx(SYSTEM, (q) => q.query(`update gl.remote_cache set fetched_at = now() - interval '10 minutes'`).then(() => undefined));
    let calls = 0;
    h.setFetcher({ getJson: async () => { calls++; throw new Error('Timed out'); } });
    expect(await runOp(h, worker, 'inventory.catalog', {})).toMatchObject({ stale: true, error: 'unreachable' });
    expect(calls).toBe(1);
    expect(await runOp(h, worker, 'inventory.catalog', {})).toMatchObject({ stale: true, error: 'unreachable' });
    expect(await runOp(h, worker, 'inventory.zone', { zoneId: h.seed.zoneIds['A-01'] as string })).toBeTruthy();
    expect(calls).toBe(1);
    // once the back-off has passed, the next view tries again (and recovers)
    h.setFetcher(fixtureFetcher);
    expect(await runOp(h, worker, 'inventory.catalog', {}, { now: new Date(Date.now() + FAILURE_BACKOFF_MS + 5_000) })).toMatchObject({ stale: false, error: null });
  });
});
