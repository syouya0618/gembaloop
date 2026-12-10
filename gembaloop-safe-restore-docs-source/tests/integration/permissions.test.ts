import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CtxRole } from '@/core/db';
import { AppError } from '@/core/errors';
import { isMutation, ops, runOp, type OpName } from '@/core/ops';
import { createHarness, type Harness } from '../helpers/harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => h.close());

const code = async (p: Promise<unknown>): Promise<string> => p.then(() => 'OK', (e: unknown) => (e instanceof AppError ? e.code : `THROWN:${String((e as { code?: string }).code ?? e)}`));
/** Raw SQL in a given RLS context — what an attacker with a bug in the ops layer could reach at most. */
const sql = <T = Record<string, unknown>>(role: CtxRole, userId: string | null, text: string, params: unknown[] = []) => h.db.tx({ role, userId }, (q) => q.query<T>(text, params));
const sqlState = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => String((e as { code?: string }).code));

describe('role checks in the operation layer', () => {
  it('a viewer can run no mutation at all', async () => {
    const viewer = h.seed.actors.viewer;
    const mutations = (Object.keys(ops) as OpName[]).filter((n) => isMutation(n) && !ops[n].roles.includes('viewer'));
    expect(mutations.length).toBeGreaterThan(40);
    for (const name of mutations) expect(await code(runOp(h, viewer, name, {})), name).toBe('FORBIDDEN');
  });

  it('the only mutations open to every role are personal ones', () => {
    const open = (Object.keys(ops) as OpName[]).filter((n) => isMutation(n) && ops[n].roles.includes('viewer')).sort();
    expect(open).toEqual(['notifications.read', 'profile.update', 'reports.export']);
  });

  it('workers cannot manage schedules, templates, zones, users or integrations', async () => {
    const w = h.seed.actors.worker;
    for (const name of ['taskDefs.save', 'templates.save', 'zones.save', 'maps.save', 'schedule.publish', 'occurrences.assign', 'reviews.save', 'calendar.set'] as const) expect(await code(runOp(h, w, name, {})), name).toBe('FORBIDDEN');
    for (const name of ['users.invite', 'users.update', 'org.update', 'teams.save', 'integration.save', 'apiTokens.create', 'kiosk.pair', 'audit.list', 'org.get'] as const) {
      expect(await code(runOp(h, w, name, {})), name).toBe('FORBIDDEN');
      expect(await code(runOp(h, h.seed.actors.leader, name, {})), `leader ${name}`).toBe('FORBIDDEN');
    }
  });

  it('rejects unknown operations and unknown input fields (strict schemas)', async () => {
    expect(await code(runOp(h, h.seed.actors.admin, 'does.not.exist' as OpName, {}))).toBe('NOT_FOUND');
    expect(await code(runOp(h, h.seed.actors.admin, 'zones.list', { includeInactive: false, role: 'admin' }))).toBe('VALIDATION');
    expect(await code(runOp(h, h.seed.actors.admin, 'zones.get', { id: "x' or 1=1 --" }))).toBe('VALIDATION');
  });

  it('login ids are visible to admins only', async () => {
    expect((await runOp(h, h.seed.actors.admin, 'users.list', {}))[0]?.login).toBeTruthy();
    expect((await runOp(h, h.seed.actors.worker, 'users.list', {}))[0]?.login).toBeUndefined();
  });
});

describe('zone / team scoping (enforced by row-level security)', () => {
  it('a zone restricted to another team is invisible, together with everything recorded in it', async () => {
    const { admin, worker, worker3 } = h.seed.actors; // worker3 is in the logistics team that owns B-03
    const b03 = h.seed.zoneIds['B-03'] as string;
    const imp = await runOp(h, worker3, 'improvements.create', { title: 'B-03 dock door seal', zoneId: b03, clientRequestId: 'scope-test-0001' });

    expect((await runOp(h, worker3, 'zones.list', {})).some((z) => z.id === b03)).toBe(true);
    expect((await runOp(h, worker, 'zones.list', {})).some((z) => z.id === b03)).toBe(false);
    expect(await code(runOp(h, worker, 'zones.get', { id: b03 }))).toBe('NOT_FOUND');
    expect(await code(runOp(h, worker, 'improvements.get', { id: imp.id }))).toBe('NOT_FOUND');
    expect((await runOp(h, worker, 'improvements.list', { q: 'dock door' })).total).toBe(0);
    expect((await runOp(h, admin, 'improvements.list', { q: 'dock door' })).total).toBe(1);
    // Writing into a zone you cannot see is refused by the database policy, not just by the UI.
    expect(await code(runOp(h, worker, 'improvements.create', { title: 'sneaky', zoneId: b03, clientRequestId: 'scope-test-0002' }))).toBe('FORBIDDEN');
    expect(await sql('worker', worker.id, `select id from gl.improvements where id = $1`, [imp.id])).toEqual([]);
    expect(await sqlState(sql('worker', worker.id, `update gl.improvements set title = 'x' where id = $1 returning id`, [imp.id]).then((r) => (r.length === 0 ? Promise.reject({ code: 'NO_ROWS' }) : r)))).toBe('NO_ROWS');
  });
});

describe('database-level guarantees (defence in depth)', () => {
  it('without an RLS context nothing is readable', async () => {
    const rows = await h.db.tx({ role: 'none' as CtxRole, userId: null }, (q) => q.query(`select 1 from gl.improvements`));
    expect(rows).toEqual([]);
  });

  it('secrets are unreachable from every user role', async () => {
    const { worker, admin } = h.seed.actors;
    for (const [role, id] of [['worker', worker.id], ['admin', admin.id]] as const) {
      for (const table of ['credentials', 'sessions', 'rate_limits']) expect(await sql(role, id, `select * from gl.${table}`), `${role} ${table}`).toEqual([]);
      expect(await sql(role, id, `select token_hash from gl.auth_tokens`), `${role} auth_tokens`).toEqual([]);
    }
    expect(await sql('worker', worker.id, `select token_hash from gl.api_tokens`)).toEqual([]);
    expect(await sql('worker', worker.id, `select * from gl.kiosk_devices`)).toEqual([]);
  });

  it('a member cannot promote themselves, and the last admin cannot be removed', async () => {
    const { worker, admin } = h.seed.actors;
    expect(await sqlState(sql('worker', worker.id, `update gl.users set role = 'admin' where id = $1`, [worker.id]))).toBe('42501');
    expect(await sqlState(sql('worker', worker.id, `update gl.users set theme = 'dark' where id = $1`, [worker.id]))).toBe('OK');
    const me = await runOp(h, admin, 'users.list', { includeInactive: true });
    const self = me.find((u) => u.id === admin.id)!;
    expect(await code(runOp(h, admin, 'users.update', { id: admin.id, version: self.version, name: self.name, role: 'worker', status: 'active' }))).toBe('VALIDATION');
    expect(await code(runOp(h, admin, 'users.update', { id: admin.id, version: self.version, name: self.name, role: 'admin', status: 'disabled' }))).toBe('VALIDATION');
  });

  it('audit log, published template versions and histories are append-only for the application role', async () => {
    const admin = h.seed.actors.admin;
    expect(await sqlState(sql('admin', admin.id, `delete from gl.audit_log`))).toBe('42501');
    expect(await sqlState(sql('admin', admin.id, `update gl.audit_log set action = 'x'`))).toBe('42501');
    expect(await sqlState(sql('admin', admin.id, `update gl.template_versions set items = '[]'::jsonb`))).toBe('42501');
    expect(await sqlState(sql('admin', admin.id, `delete from gl.improvement_events`))).toBe('42501');
    expect(await sqlState(sql('admin', admin.id, `update gl.inspection_revisions set reason = 'x'`))).toBe('42501');
    expect(await sqlState(sql('admin', admin.id, `truncate gl.improvements`))).toBe('42501');
    expect(await sqlState(sql('admin', admin.id, `create table gl.evil (a int)`))).toBe('42501');
    expect(await sqlState(sql('admin', admin.id, `drop table gl.users`))).toBe('42501');
  });

  it('every mutation leaves an audit entry attributed to the actor', async () => {
    const { admin, worker } = h.seed.actors;
    const imp = await runOp(h, worker, 'improvements.create', { title: 'audit me', clientRequestId: 'audit-test-0001' });
    const rows = await sql<{ actor_id: string; action: string }>('admin', admin.id, `select actor_id, action from gl.audit_log where target_id = $1`, [imp.id]);
    expect(rows).toEqual([{ actor_id: worker.id, action: 'improvements.create' }]);
    // …and workers cannot read the audit log at all.
    expect(await sql('worker', worker.id, `select 1 from gl.audit_log`)).toEqual([]);
  });

  it('the signage role sees aggregates only: no names (by default), no photos, no notes', async () => {
    expect(await sql('kiosk', null, `select name from gl.users`)).toEqual([]);
    expect(await sql('kiosk', null, `select 1 from gl.attachments`)).toEqual([]);
    expect(await sql('kiosk', null, `select 1 from gl.improvement_events`)).toEqual([]);
    expect((await sql('kiosk', null, `select 1 from gl.zones`)).length).toBeGreaterThan(0);
    expect(await sqlState(sql('kiosk', null, `update gl.improvements set title = 'x'`).then((r) => r))).toBe('OK'); // 0 rows: no write policy matches
    expect((await sql<{ n: number }>('admin', h.seed.actors.admin.id, `select count(*)::int as n from gl.improvements where title = 'x'`))[0]?.n).toBe(0);
  });
});
