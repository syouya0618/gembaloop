import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportBackup, restoreBackup } from '@/core/backup';
import { SYSTEM } from '@/core/db';
import { floorScene } from '@/core/demo/png';
import { addDays, weekday } from '@/core/domain/dates';
import { AppError } from '@/core/errors';
import { runOp, withCtx } from '@/core/ops';
import { loadOrg } from '@/core/ops/kit';
import { addAttachment, readAttachment } from '@/core/ops/records';
import { HORIZON_DAYS, reconcileAll } from '@/core/ops/schedule';
import { createHarness, createRestoreTargetDb, testEnv, type Harness } from '../helpers/harness';
import { fixtureFetcher } from '@/core/adapters';
import type { Db } from '@/core/db';
import type { Actor } from '@/core/domain/rules';

let h: Harness;
let today: string;
beforeAll(async () => {
  h = await createHarness();
  today = (await runOp(h, h.seed.actors.admin, 'session.me', {})).today;
});
afterAll(async () => h.close());

const fail = async (p: Promise<unknown>): Promise<AppError> => p.then(() => { throw new Error('expected a failure'); }, (e: unknown) => { if (e instanceof AppError) return e; throw e; });
const count = async (sql: string, params: unknown[] = []) => Number((await h.db.tx(SYSTEM, (q) => q.query<{ n: number }>(sql, params)))[0]?.n);
/** The next working weekday strictly after today (the seed closes Saturday and Sunday). */
const nextOpen = (from: string, skip = 1): string => {
  let d = from;
  for (let left = skip; left > 0; ) {
    d = addDays(d, 1);
    if (weekday(d) !== 0 && weekday(d) !== 6) left--;
  }
  return d;
};

describe('schedule generation and rota', () => {
  it('reconciliation is idempotent: running it again creates nothing', async () => {
    const before = await count(`select count(*)::int as n from gl.occurrences`);
    const r = await h.db.tx(SYSTEM, async (q) => reconcileAll(q, await loadOrg(q), today));
    expect(r.created).toBe(0);
    expect(await count(`select count(*)::int as n from gl.occurrences`)).toBe(before);
    expect(await count(`select count(*)::int as n from (select task_def_id, day from gl.occurrences group by 1, 2 having count(*) > 1) d`)).toBe(0);
    expect(await count(`select count(*)::int as n from gl.occurrences where day > $1::date + ${HORIZON_DAYS}`, [today])).toBe(0);
  });

  it('editing a definition re-plans only the open future; the past, today, published rotas and manual changes stay', async () => {
    const { leader, worker, worker2 } = h.seed.actors;
    const defs = await runOp(h, leader, 'taskDefs.list', {});
    const cleaning = defs.find((d) => d.title === '通路・床の清掃')!;
    const pastBefore = await h.db.tx(SYSTEM, (q) => q.query(`select o.id, o.status, o.version, (select jsonb_agg(a.user_id order by a.user_id) from gl.occurrence_assignees a where a.occurrence_id = o.id) as who from gl.occurrences o where o.task_def_id = $1 and o.day <= $2 order by o.day`, [cleaning.id, today]));
    expect(pastBefore.length).toBeGreaterThan(5);

    // a manual reassignment in the future must survive the re-plan
    const future = await runOp(h, leader, 'occurrences.list', { from: nextOpen(today), to: nextOpen(today, 3), taskDefId: cleaning.id });
    const manual = future[0]!;
    await runOp(h, leader, 'occurrences.assign', { id: manual.id, version: manual.version, assigneeIds: [leader.id], reason: '休暇の代理' });

    const { id, version, ...rest } = cleaning;
    const saved = await runOp(h, leader, 'taskDefs.save', { ...rest, id, version, rotation: [worker2.id, worker.id] });
    expect(saved.created).toBeGreaterThan(0);

    const pastAfter = await h.db.tx(SYSTEM, (q) => q.query(`select o.id, o.status, o.version, (select jsonb_agg(a.user_id order by a.user_id) from gl.occurrence_assignees a where a.occurrence_id = o.id) as who from gl.occurrences o where o.task_def_id = $1 and o.day <= $2 order by o.day`, [cleaning.id, today]));
    expect(pastAfter).toEqual(pastBefore);
    const kept = (await runOp(h, leader, 'occurrences.get', { id: manual.id })).occurrence;
    expect(kept.assignees.map((a) => a.id)).toEqual([leader.id]);
    // the rest of the open future follows the new rotation (only the two members that are left)
    const replanned = await runOp(h, leader, 'occurrences.list', { from: nextOpen(today, 4), to: nextOpen(today, 9), taskDefId: cleaning.id });
    expect(new Set(replanned.flatMap((o) => o.assignees.map((a) => a.id)))).toEqual(new Set([worker.id, worker2.id]));
  });

  it('an explicitly published rota is not changed by later edits; unpublished work is hidden from workers', async () => {
    const { leader, worker, worker3 } = h.seed.actors;
    const def = (await runOp(h, leader, 'taskDefs.list', {})).find((d) => d.title === '資材置場の整理')!; // autoPublish: false
    const range = { from: nextOpen(today), to: addDays(today, 20), taskDefId: def.id };
    const hidden = await runOp(h, leader, 'occurrences.list', range);
    expect(hidden.length).toBeGreaterThan(2);
    expect(hidden.every((o) => !o.published)).toBe(true);
    expect(await runOp(h, worker, 'occurrences.list', range)).toEqual([]);
    expect((await fail(runOp(h, worker3, 'occurrences.complete', { id: hidden[0]!.id }))).code).toBe('NOT_FOUND');

    const pub = await runOp(h, leader, 'schedule.publish', { from: range.from, to: addDays(today, 10), taskDefId: def.id });
    expect(pub.published).toBeGreaterThan(0);
    const published = (await runOp(h, worker, 'occurrences.list', range)).map((o) => ({ id: o.id, day: o.day, who: o.assignees.map((a) => a.id) }));
    expect(published).toHaveLength(pub.published);

    const { id, version, ...rest } = def;
    await runOp(h, leader, 'taskDefs.save', { ...rest, id, version, rotation: [worker.id] });
    const after = (await runOp(h, worker, 'occurrences.list', { ...range, to: addDays(today, 10) })).map((o) => ({ id: o.id, day: o.day, who: o.assignees.map((a) => a.id) }));
    expect(after).toEqual(published);
    expect((await fail(runOp(h, leader, 'schedule.publish', { from: addDays(today, -3), to: today }))).code).toBe('INVALID_STATE');
  });

  it('a new closed day moves turns in the open future only', async () => {
    const { leader } = h.seed.actors;
    const def = (await runOp(h, leader, 'taskDefs.list', {})).find((d) => d.title === '5Sパトロール')!;
    const day = nextOpen(today, 12);
    expect((await runOp(h, leader, 'occurrences.list', { from: day, to: day, taskDefId: def.id })).length).toBe(1);
    await runOp(h, leader, 'calendar.set', { day, kind: 'holiday', name: '臨時休業' });
    expect(await runOp(h, leader, 'occurrences.list', { from: day, to: day, taskDefId: def.id })).toEqual([]);
    await runOp(h, leader, 'calendar.set', { day, kind: null });
    expect((await runOp(h, leader, 'occurrences.list', { from: day, to: day, taskDefId: def.id })).length).toBe(1);
    expect((await fail(runOp(h, leader, 'calendar.set', { day: addDays(today, -1), kind: 'holiday' }))).code).toBe('INVALID_STATE');
  });

  it('records work once, keeps a history of swaps, and never rewrites the past', async () => {
    const { leader, worker, worker3 } = h.seed.actors;
    const def = (await runOp(h, leader, 'taskDefs.save', { title: 'One-tap task', kind: 'other', recurrence: { freq: 'daily' }, startDate: today, onClosed: 'run', rotation: [worker.id, worker3.id] }));
    const list = await runOp(h, worker, 'occurrences.list', { from: today, to: addDays(today, 2), taskDefId: def.id });
    const [t0, t1, t2] = list as [typeof list[number], typeof list[number], typeof list[number]];

    const first = await runOp(h, worker, 'occurrences.complete', { id: t0.id, clientRequestId: 'sched-test-0001' });
    const again = await runOp(h, worker, 'occurrences.complete', { id: t0.id, clientRequestId: 'sched-test-0001' });
    expect(first).toMatchObject({ status: 'done', already: false });
    expect(again).toMatchObject({ status: 'done', already: true, version: first.version });
    expect((await fail(runOp(h, worker, 'occurrences.complete', { id: t1.id }))).code).toBe('INVALID_STATE'); // tomorrow cannot be recorded yet

    await runOp(h, leader, 'occurrences.swap', { a: { id: t1.id, version: t1.version }, b: { id: t2.id, version: t2.version }, reason: '通院のため' });
    const a = await runOp(h, leader, 'occurrences.get', { id: t1.id });
    const b = await runOp(h, leader, 'occurrences.get', { id: t2.id });
    expect(a.occurrence.assignees.map((x) => x.id)).toEqual(t2.assignees.map((x) => x.id));
    expect(b.occurrence.assignees.map((x) => x.id)).toEqual(t1.assignees.map((x) => x.id));
    expect(a.events.find((e) => e.kind === 'assign')?.detail).toMatchObject({ reason: '通院のため' });
    // stale version → conflict, nothing half-applied
    expect((await fail(runOp(h, leader, 'occurrences.swap', { a: { id: t1.id, version: t1.version }, b: { id: t2.id, version: t2.version } }))).code).toBe('CONFLICT');

    // a past day is closed even when the task was never recorded (still "planned"): pick exactly such a row,
    // otherwise the "only planned tasks" rule would mask a missing date check
    const past = (await runOp(h, leader, 'occurrences.list', { from: addDays(today, -14), to: addDays(today, -1) })).find((o) => o.status === 'planned');
    expect(past, 'the sample data must contain a missed task').toBeDefined();
    const closedDay = await fail(runOp(h, leader, 'occurrences.assign', { id: past!.id, version: past!.version, assigneeIds: [worker.id] }));
    expect(closedDay.message).toMatch(/Past days are closed/);
    expect((await runOp(h, leader, 'occurrences.get', { id: past!.id })).occurrence.version).toBe(past!.version);
    // a task with a checklist is recorded through its checklist, not by one tap
    const insp = (await runOp(h, worker, 'occurrences.list', { from: today, to: today })).find((o) => o.templateId && o.status === 'planned');
    if (insp) expect((await fail(runOp(h, worker, 'occurrences.complete', { id: insp.id }))).code).toBe('INVALID_STATE');
  });

  it('preview shows the plan and fairness without saving anything', async () => {
    const { leader, worker, worker2, worker3 } = h.seed.actors;
    const before = await count(`select count(*)::int as n from gl.task_defs`);
    const p = await runOp(h, leader, 'taskDefs.preview', { def: { title: 'Preview only', kind: 'cleaning', recurrence: { freq: 'daily' }, startDate: today, rotation: [worker.id, worker2.id, worker3.id] }, from: today, to: addDays(today, 27) });
    expect(p.plan.length).toBeGreaterThanOrEqual(18);
    const turns = Object.values(p.fairness);
    expect(Math.max(...turns) - Math.min(...turns)).toBeLessThanOrEqual(1);
    expect(p.closedDays.every((d) => !p.plan.some((x) => x.day === d))).toBe(true);
    expect(await count(`select count(*)::int as n from gl.task_defs`)).toBe(before);
  });
});

describe('reports', () => {
  it('uses real denominators and hides personal figures from workers', async () => {
    const { admin, worker } = h.seed.actors;
    const range = { from: addDays(today, -14), to: today };
    const r = await runOp(h, admin, 'reports.summary', range);
    expect(r.tasks.total).toBe(r.byDay.reduce((s, d) => s + d.total, 0));
    expect(r.tasks.rate).toBe(Math.round((r.tasks.done / r.tasks.total) * 1000) / 10);
    expect(r.byMember).not.toBeNull();
    expect((await runOp(h, worker, 'reports.summary', range)).byMember).toBeNull();
    // a period / zone without any scheduled work reports "not applicable", never 0% or 100%
    const empty = await runOp(h, admin, 'reports.summary', { from: '2020-01-01', to: '2020-01-31' });
    expect(empty.tasks).toMatchObject({ total: 0, rate: null });
    expect(empty.inspections.ngRate).toBeNull();
    expect(empty.improvements.avgDaysToClose).toBeNull();
    expect((await fail(runOp(h, admin, 'reports.summary', { from: today, to: addDays(today, -1) }))).code).toBe('VALIDATION');
  });

  it('exports are formula-safe, name-free for workers, and audited', async () => {
    const { admin, worker } = h.seed.actors;
    await runOp(h, worker, 'improvements.create', { title: '=HYPERLINK("http://evil.example","x")', clientRequestId: 'report-test-0001' });
    const range = { from: addDays(today, -1), to: today };
    const csv = (await runOp(h, admin, 'reports.export', { ...range, dataset: 'improvements', format: 'csv' })).content;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    const json = JSON.parse((await runOp(h, admin, 'reports.export', { ...range, dataset: 'improvements', format: 'json' })).content) as { rows: { title: string }[] };
    expect(json.rows.some((x) => x.title.startsWith('=HYPERLINK'))).toBe(true); // JSON keeps the original text
    const tasksAdmin = (await runOp(h, admin, 'reports.export', { from: addDays(today, -7), to: today, dataset: 'tasks', format: 'csv' })).content;
    const tasksWorker = (await runOp(h, worker, 'reports.export', { from: addDays(today, -7), to: today, dataset: 'tasks', format: 'csv' })).content;
    expect(tasksAdmin).toContain('田中');
    expect(tasksWorker).not.toContain('田中');
    expect(await count(`select count(*)::int as n from gl.audit_log where action = 'reports.export'`)).toBe(4);
  });
});

/** Everything in the catalogs that decides who may do what in schema `gl`, read as the owner. */
const permissionSnapshot = (db: Db) =>
  db.owner(async (q) => ({
    appRole: await q.query(`select rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'gl_app'`),
    tables: await q.query<{ t: string; rls: boolean; forced: boolean }>(
      `select c.relname as t, c.relrowsecurity as rls, c.relforcerowsecurity as forced
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'gl' and c.relkind = 'r' order by 1`,
    ),
    policies: await q.query(`select tablename, policyname, cmd, roles::text as roles, qual, with_check from pg_policies where schemaname = 'gl' order by 1, 2`),
    grants: await q.query(`select table_name, privilege_type from information_schema.role_table_grants where table_schema = 'gl' and grantee = 'gl_app' order by 1, 2`),
    functions: await q.query(
      `select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef, coalesce(p.proconfig::text, '') as config,
              has_function_privilege('gl_app', p.oid, 'execute') as app_exec
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'gl' order by 1, 2`,
    ),
  }));

const VISIBLE = ['improvements', 'zones', 'users', 'inspections', 'attachments', 'occurrences', 'task_defs', 'templates'] as const;
/** How many rows of each table every sample user can see through row-level security. */
async function visibility(db: Db, actors: Record<string, Actor>): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [key, a] of Object.entries(actors)) {
    out[key] = await db.tx({ userId: a.id, role: a.role }, async (q) => {
      const row: Record<string, number> = {};
      for (const t of VISIBLE) row[t] = Number((await q.query<{ n: number }>(`select count(*)::int as n from gl.${t}`))[0]?.n);
      return row;
    });
  }
  return out;
}
const visibleAudit = async (db: Db, a: Actor) => Number((await db.tx({ userId: a.id, role: a.role }, (q) => q.query<{ n: number }>(`select count(*)::int as n from gl.audit_log`)))[0]?.n);
const clusterId = (db: Db) => db.owner(async (q) => String((await q.query<{ id: string }>(`select system_identifier::text as id from pg_control_system()`))[0]?.id));

describe('backup and restore', () => {
  it('round-trips the whole installation into an isolated database; dry-run changes nothing', async () => {
    const { admin, worker } = h.seed.actors;
    const imp = await runOp(h, worker, 'improvements.create', { title: 'Backup marker', assigneeId: worker.id, clientRequestId: 'backup-test-0001' });
    const png = floorScene(0.3, 9, 32, 24);
    const att = await withCtx(h, worker, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'evidence', bytes: png, mime: 'image/png' }));
    const backup = JSON.parse(JSON.stringify(await exportBackup(h.db, h.env))) as Awaited<ReturnType<typeof exportBackup>>;
    expect(backup.files.length).toBeGreaterThanOrEqual(5);
    expect(backup.tables.sessions).toBeUndefined();
    // what the source looks like at the moment of the backup: permissions in the catalogs, and what each user can see
    const sourcePermissions = await permissionSnapshot(h.db);
    const sourceVisibility = await visibility(h.db, h.seed.actors);
    expect(sourcePermissions.tables.length).toBeGreaterThan(20);
    expect(sourcePermissions.tables.filter((t) => !t.rls || !t.forced)).toEqual([]);
    // row-level security really separates the sample users; otherwise comparing what they see would prove nothing
    expect(new Set(Object.values(sourceVisibility).map((v) => JSON.stringify(v))).size).toBeGreaterThan(1);

    // dry-run against the live database: full restore inside a transaction, rolled back
    const marker = await runOp(h, worker, 'improvements.create', { title: 'Created after the backup', clientRequestId: 'backup-test-0002' });
    const dry = await restoreBackup(h.db, h.env, backup, { dryRun: true });
    expect(dry).toMatchObject({ ok: true, dryRun: true, missingFiles: [] });
    expect(dry.counts.improvements).toBe(backup.tables.improvements!.length);
    expect((await runOp(h, worker, 'improvements.get', { id: marker.id })).improvement.title).toBe('Created after the backup');

    // real restore into a brand-new, isolated database (another PostgreSQL cluster under `pnpm test:postgres:local`)
    const db2 = await createRestoreTargetDb();
    const rt2 = { db: db2, env: testEnv({ current: fixtureFetcher }) };
    try {
      if (process.env.GL_TEST_DATABASE_URL_RESTORE) expect(await clusterId(db2), 'the restore target must be a different cluster').not.toBe(await clusterId(h.db));
      const report = await restoreBackup(db2, rt2.env, backup, { dryRun: false });
      expect(report.counts).toEqual(dry.counts);
      // permissions: the catalogs of the target match the source, and every user sees exactly what they saw before
      expect(await permissionSnapshot(db2)).toEqual(sourcePermissions);
      expect(await visibility(db2, h.seed.actors)).toEqual(sourceVisibility);
      expect(await visibleAudit(db2, admin)).toBeGreaterThan(0);
      expect(await visibleAudit(db2, worker)).toBe(0);
      // the restricted role still cannot rewrite history in the restored database, not even with the system context
      await expect(db2.tx(SYSTEM, (q) => q.query(`delete from gl.audit_log`))).rejects.toThrow(/permission denied/i);
      const restored = await runOp(rt2, admin, 'improvements.get', { id: imp.id });
      expect(restored.improvement).toMatchObject({ title: 'Backup marker', seq: imp.seq });
      expect(restored.events.map((e) => e.kind)).toEqual(['create', 'attach']);
      expect(Array.from((await withCtx(rt2, admin, (c) => readAttachment(c, att.id))).bytes)).toEqual(Array.from(png));
      expect((await runOp(rt2, admin, 'org.get', {})).instanceId).toBe(backup.instanceId);
      // sequences continue after the restored data instead of colliding with it
      const next = await runOp(rt2, worker, 'improvements.create', { title: 'After restore', clientRequestId: 'backup-test-0003' });
      expect(next.seq).toBeGreaterThan(Math.max(...backup.tables.improvements!.map((r) => Number(r.seq))));
      expect((await runOp(rt2, admin, 'audit.list', {})).total).toBeGreaterThan(backup.tables.audit_log!.length);
      // table-by-table: the restored database exports the same rows (ignoring the two rows written above)
      const again = await exportBackup(db2, rt2.env);
      for (const t of ['users', 'zones', 'templates', 'template_versions', 'task_defs', 'occurrences', 'inspections', 'inspection_answers', 'attachments', 'reviews', 'zone_teams']) expect(again.tables[t], t).toEqual(backup.tables[t]);
    } finally {
      await db2.close();
    }
  });

  it('refuses files that are not a matching GembaLoop backup, leaving data untouched', async () => {
    const before = await count(`select count(*)::int as n from gl.improvements`);
    const good = await exportBackup(h.db, h.env);
    for (const bad of [{}, { ...good, format: 'something-else' }, { ...good, schemaVersion: 999 }, { ...good, tables: { ...good.tables, pg_authid: [] } }, { ...good, tables: { ...good.tables, users: good.tables.users!.map((u) => ({ ...u, role: 'worker' })) } }, { ...good, tables: { ...good.tables, org: [] } }]) {
      expect((await fail(restoreBackup(h.db, h.env, bad, { dryRun: false }))).code).toBe('VALIDATION');
    }
    expect(await count(`select count(*)::int as n from gl.improvements`)).toBe(before);
    expect(await count(`select count(*)::int as n from gl.users where role = 'admin'`)).toBe(1);
  });
});
