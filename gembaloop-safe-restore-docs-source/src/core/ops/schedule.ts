import { z } from 'zod';
import type { Queryable } from '../db';
import { addDays, diffDays, type Day } from '../domain/dates';
import { fairness, isClosed, planOccurrences, recurrenceSchema, type CalendarRules, type Recurrence } from '../domain/recurrence';
import { badState, invalid, notFound } from '../errors';
import { ANY, STAFF, WRITERS, count, first, insertRow, json, many, must, mutation, none, notify, occUpdate, query, zDay, zId, zName, zRequestId, zText, zVersion, type Ctx, type OrgRow } from './kit';

/** How far ahead occurrences are materialised. */
export const HORIZON_DAYS = 42;

export interface TaskDefRow {
  id: string;
  title: string;
  kind: 'cleaning' | 'inspection' | 'other';
  templateId: string | null;
  zoneId: string | null;
  recurrence: Recurrence;
  startDate: Day;
  endDate: Day | null;
  onClosed: 'skip' | 'next' | 'run';
  startTime: string | null;
  assigneesPer: number;
  rotation: string[];
  autoPublish: boolean;
  active: boolean;
  version: number;
}

export interface OccurrenceRow {
  id: string;
  taskDefId: string;
  title: string;
  kind: TaskDefRow['kind'];
  templateId: string | null;
  zoneId: string | null;
  zoneCode: string | null;
  zoneName: string | null;
  day: Day;
  startTime: string | null;
  status: 'planned' | 'done' | 'skipped';
  published: boolean;
  note: string;
  completedAt: string | null;
  completedBy: string | null;
  inspectionId: string | null;
  version: number;
  assignees: { id: string; name: string }[];
  /** Planned, in the past and never recorded: shown as "not recorded", never as done. */
  missed: boolean;
}

const DEF_COLS = `id, title, kind, template_id, zone_id, recurrence, start_date, end_date, on_closed, start_time, assignees_per, rotation, auto_publish, active, version`;

const defInput = z.strictObject({
  title: zName(120),
  kind: z.enum(['cleaning', 'inspection', 'other']),
  templateId: zId.nullable().default(null),
  zoneId: zId.nullable().default(null),
  recurrence: recurrenceSchema,
  startDate: zDay,
  endDate: zDay.nullable().default(null),
  onClosed: z.enum(['skip', 'next', 'run']).default('skip'),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  assigneesPer: z.number().int().min(1).max(10).default(1),
  rotation: z.array(zId).max(100).default([]),
  autoPublish: z.boolean().default(true),
  active: z.boolean().default(true),
});

export async function loadCalendar(q: Queryable, org: Pick<OrgRow, 'closedWeekdays'>, from: Day, to: Day): Promise<CalendarRules> {
  const rows = await q.query<{ day: string; kind: 'holiday' | 'workday' }>(`select day, kind from gl.calendar_days where day between $1 and $2`, [from, to]);
  const exceptions: CalendarRules['exceptions'] = {};
  for (const r of rows) exceptions[r.day] = r.kind;
  return { closedWeekdays: org.closedWeekdays, exceptions };
}

/**
 * Idempotent materialisation of one definition: inserts the missing occurrences from today up to the horizon.
 * Existing rows (published rota, recorded work, manual reassignments) are never touched.
 */
export async function reconcileDef(q: Queryable, org: OrgRow, today: Day, def: TaskDefRow, actorId: string | null): Promise<number> {
  if (!def.active) return 0;
  const horizon = addDays(today, HORIZON_DAYS);
  const cal = await loadCalendar(q, org, def.startDate, horizon);
  const plan = planOccurrences({ ...def, recurrence: recurrenceSchema.parse(def.recurrence) }, def.startDate, horizon, cal, -1).filter((p) => p.day >= today);
  let created = 0;
  for (const p of plan) {
    const row = (
      await q.query<{ id: string }>(
        `insert into gl.occurrences (task_def_id, day, seq, published) values ($1, $2, $3, $4) on conflict (task_def_id, day) do nothing returning id`,
        [def.id, p.day, p.seq, def.autoPublish],
      )
    )[0];
    if (!row) continue;
    created++;
    for (const userId of p.assignees) await q.query(`insert into gl.occurrence_assignees (occurrence_id, user_id) values ($1, $2) on conflict do nothing`, [row.id, userId]);
    await q.query(`insert into gl.occurrence_events (occurrence_id, actor_id, kind, detail) values ($1, $2, 'generate', $3::text::jsonb)`, [row.id, actorId, JSON.stringify({ seq: p.seq, assignees: p.assignees })]);
  }
  return created;
}

/**
 * Self-hosted, idempotent reconciliation (no external cron needed): materialises schedules and
 * raises the day's in-app notifications. Safe to run any number of times.
 */
export async function reconcileAll(q: Queryable, org: OrgRow, today: Day): Promise<{ created: number; notified: number }> {
  const defs = await many<TaskDefRow>(q, `select ${DEF_COLS} from gl.task_defs where active`);
  let created = 0;
  for (const def of defs) created += await reconcileDef(q, org, today, def, null);
  // Delivery goes through gl.notify (definer, de-duplicated): the caller — the system job or a leader pressing
  // "reconcile" — is not allowed to read other people's notification rows, so INSERT … RETURNING would be refused.
  const tasks = await q.query(
    `select gl.notify(a.user_id, 'task_today', jsonb_build_object('title', d.title, 'day', o.day::text), '/tasks', 'task:' || o.id::text)
       from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id join gl.occurrence_assignees a on a.occurrence_id = o.id
      where o.day = $1::date and o.published and o.status = 'planned'`,
    [today],
  );
  const overdue = await q.query(
    `select gl.notify(i.assignee_id, 'improvement_overdue', jsonb_build_object('title', i.title, 'seq', i.seq, 'dueDate', i.due_date::text), '/improvements/' || i.id::text, 'overdue:' || i.id::text || ':' || $1::text)
       from gl.improvements i
      where i.assignee_id is not null and i.status <> 'done' and i.due_date < $1::text::date`,
    [today],
  );
  // `notified` counts delivery attempts; repeats on the same day are ignored by the de-duplication key.
  return { created, notified: tasks.length + overdue.length };
}

/**
 * Re-plans the open future after a rule change (definition edited, closed day added / removed).
 * Never touches today or the past, an explicitly published rota, recorded work or a manual reassignment.
 */
export async function replanOpenFuture(ctx: Pick<Ctx, 'q' | 'org' | 'today' | 'actor'>, defId?: string, wasAutoPublish?: boolean): Promise<number> {
  const defs = await many<TaskDefRow>(ctx.q, `select ${DEF_COLS} from gl.task_defs where ($1::uuid is null or id = $1)`, [defId ?? null]);
  let created = 0;
  for (const def of defs) {
    await ctx.q.query(
      `delete from gl.occurrences o
        where o.task_def_id = $1 and o.day > $2::date and o.status = 'planned' and (not o.published or $3)
          and not exists (select 1 from gl.occurrence_events e where e.occurrence_id = o.id and e.kind = 'assign')`,
      [def.id, ctx.today, wasAutoPublish ?? def.autoPublish],
    );
    created += await reconcileDef(ctx.q, ctx.org, ctx.today, def, ctx.actor.id);
  }
  return created;
}

async function validateDef(ctx: Ctx, i: z.output<typeof defInput>): Promise<void> {
  if (i.kind === 'inspection' && !i.templateId) throw invalid('An inspection task needs a checklist template');
  if (i.endDate && i.endDate < i.startDate) throw invalid('End date must not be before the start date');
  if (i.templateId) {
    const t = await first<{ currentVersion: number; archived: boolean }>(ctx.q, `select current_version, archived from gl.templates where id = $1`, [i.templateId]);
    if (!t) throw notFound('template');
    if (t.archived || t.currentVersion === 0) throw badState('Publish the checklist template before scheduling it');
  }
  if (i.rotation.length > 0) {
    const n = await count(ctx.q, `select count(*)::int as n from gl.users where status = 'active' and id in (select jsonb_array_elements_text($1::text::jsonb)::uuid)`, [JSON.stringify([...new Set(i.rotation)])]);
    if (n !== new Set(i.rotation).size) throw invalid('Rotation contains an unknown or inactive member');
  }
}

const OCC_SELECT = `
  select o.id, o.task_def_id, d.title, d.kind, d.template_id, d.zone_id, z.code as zone_code, z.name as zone_name, o.day, d.start_time,
         o.status, o.published, o.note, o.completed_at, o.completed_by, o.inspection_id, o.version,
         coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) order by u.name, u.id)
                     from gl.occurrence_assignees a join gl.users u on u.id = a.user_id where a.occurrence_id = o.id), '[]'::jsonb) as assignees,
         (o.status = 'planned' and o.day < $1::date) as missed
    from gl.occurrences o
    join gl.task_defs d on d.id = o.task_def_id
    left join gl.zones z on z.id = d.zone_id`;

export async function getOccurrence(ctx: Pick<Ctx, 'q' | 'today'>, id: string): Promise<OccurrenceRow> {
  return must<OccurrenceRow>(ctx.q, 'task', `${OCC_SELECT} where o.id = $2`, [ctx.today, id]);
}

async function logEvent(ctx: Ctx, occurrenceId: string, kind: string, detail: Record<string, unknown>): Promise<void> {
  await ctx.q.query(`insert into gl.occurrence_events (occurrence_id, actor_id, kind, detail) values ($1, $2, $3, $4::text::jsonb)`, [occurrenceId, ctx.actor.id, kind, JSON.stringify(detail)]);
}

async function setAssignees(ctx: Ctx, occ: OccurrenceRow, assigneeIds: string[], reason: string): Promise<void> {
  if (occ.day < ctx.today) throw badState('Past days are closed; the rota cannot be changed afterwards');
  if (occ.status !== 'planned') throw badState('Only planned tasks can be reassigned');
  const ids = [...new Set(assigneeIds)];
  const n = await count(ctx.q, `select count(*)::int as n from gl.users where status = 'active' and id in (select jsonb_array_elements_text($1::text::jsonb)::uuid)`, [JSON.stringify(ids)]);
  if (n !== ids.length) throw invalid('Unknown or inactive member');
  await ctx.q.query(`delete from gl.occurrence_assignees where occurrence_id = $1`, [occ.id]);
  for (const userId of ids) await ctx.q.query(`insert into gl.occurrence_assignees (occurrence_id, user_id) values ($1, $2)`, [occ.id, userId]);
  await logEvent(ctx, occ.id, 'assign', { from: occ.assignees.map((a) => a.id), to: ids, reason });
  if (occ.published) for (const userId of ids) await notify(ctx, userId, 'task_assigned', { title: occ.title, day: occ.day }, '/schedule');
}

export const scheduleOps = {
  'taskDefs.list': query(ANY, z.strictObject({ includeInactive: z.boolean().default(false) }), async (ctx, i) =>
    many<TaskDefRow>(ctx.q, `select ${DEF_COLS} from gl.task_defs where ($1 or active) order by title, id`, [i.includeInactive]),
  ),

  'taskDefs.save': mutation(STAFF, defInput.extend({ id: zId.optional(), version: zVersion.optional() }), async (ctx, i) => {
    await validateDef(ctx, i);
    const values = {
      title: i.title,
      kind: i.kind,
      template_id: i.templateId,
      zone_id: i.zoneId,
      recurrence: json(i.recurrence),
      start_date: i.startDate,
      end_date: i.endDate,
      on_closed: i.onClosed,
      start_time: i.startTime,
      assignees_per: i.assigneesPer,
      rotation: json(i.rotation),
      auto_publish: i.autoPublish,
      active: i.active,
    };
    if (i.id && i.version) {
      const before = await must<TaskDefRow>(ctx.q, 'task definition', `select ${DEF_COLS} from gl.task_defs where id = $1`, [i.id]);
      const def = await occUpdate<TaskDefRow>(ctx.q, 'task_defs', i.id, i.version, values, 'task definition');
      const created = await replanOpenFuture(ctx, def.id, before.autoPublish);
      return { id: def.id, version: def.version, created };
    }
    const def = await insertRow<TaskDefRow>(ctx.q, 'task_defs', values);
    const created = await reconcileDef(ctx.q, ctx.org, ctx.today, def, ctx.actor.id);
    return { id: def.id, version: def.version, created };
  }),

  /** Shows what would be generated (and how fairly turns are spread) before anything is saved or published. */
  'taskDefs.preview': query(STAFF, z.strictObject({ def: defInput, from: zDay, to: zDay }), async (ctx, i) => {
    if (i.to < i.from || diffDays(i.to, i.from) > 92) throw invalid('Preview range must be 1 to 93 days');
    const cal = await loadCalendar(ctx.q, ctx.org, i.def.startDate < i.from ? i.def.startDate : i.from, i.to);
    const plan = planOccurrences(i.def, i.def.startDate, i.to, cal, -1).filter((p) => p.day >= i.from);
    const closedDays: Day[] = [];
    for (let d = i.from; d <= i.to; d = addDays(d, 1)) if (isClosed(d, cal)) closedDays.push(d);
    return { plan, fairness: fairness(plan), closedDays };
  }),

  'schedule.reconcile': mutation(STAFF, none, async (ctx) => reconcileAll(ctx.q, ctx.org, ctx.today)),

  /** Publishing makes a previewed rota visible to workers. */
  'schedule.publish': mutation(STAFF, z.strictObject({ from: zDay, to: zDay, taskDefId: zId.optional() }), async (ctx, i) => {
    if (i.from < ctx.today) throw badState('Past days are closed');
    const rows = await ctx.q.query<{ id: string }>(
      `update gl.occurrences set published = true, version = version + 1
        where day between $1 and $2 and not published and ($3::uuid is null or task_def_id = $3) returning id`,
      [i.from, i.to, i.taskDefId ?? null],
    );
    for (const r of rows) await logEvent(ctx, r.id, 'publish', {});
    return { published: rows.length };
  }),

  'occurrences.list': query(ANY, z.strictObject({ from: zDay, to: zDay, zoneId: zId.optional(), assigneeId: zId.optional(), taskDefId: zId.optional(), mine: z.boolean().default(false) }), async (ctx, i) => {
    if (i.to < i.from || diffDays(i.to, i.from) > 62) throw invalid('Range must be 1 to 63 days');
    const assignee = i.mine ? ctx.actor.id : (i.assigneeId ?? null);
    return many<OccurrenceRow>(
      ctx.q,
      `${OCC_SELECT}
        where o.day between $2 and $3
          and ($4::uuid is null or d.zone_id = $4)
          and ($5::uuid is null or exists (select 1 from gl.occurrence_assignees a where a.occurrence_id = o.id and a.user_id = $5))
          and ($6::uuid is null or o.task_def_id = $6)
        order by o.day, d.start_time nulls last, d.title, o.id`,
      [ctx.today, i.from, i.to, i.zoneId ?? null, assignee, i.taskDefId ?? null],
    );
  }),

  'occurrences.get': query(ANY, z.strictObject({ id: zId }), async (ctx, i) => {
    const occurrence = await getOccurrence(ctx, i.id);
    const events = await many<{ id: string; kind: string; detail: Record<string, unknown>; at: string; actorName: string | null }>(
      ctx.q,
      `select e.id, e.kind, e.detail, e.at, u.name as actor_name from gl.occurrence_events e left join gl.users u on u.id = e.actor_id where e.occurrence_id = $1 order by e.at, e.id`,
      [i.id],
    );
    return { occurrence, events };
  }),

  'occurrences.assign': mutation(STAFF, z.strictObject({ id: zId, version: zVersion, assigneeIds: z.array(zId).max(10), reason: zText(300).default('') }), async (ctx, i) => {
    const occ = await getOccurrence(ctx, i.id);
    const row = await occUpdate<{ id: string; version: number }>(ctx.q, 'occurrences', i.id, i.version, {}, 'task');
    await setAssignees(ctx, occ, i.assigneeIds, i.reason);
    return { id: row.id, version: row.version };
  }),

  /** Swap two turns (substitution). Both sides are recorded in the history. */
  'occurrences.swap': mutation(STAFF, z.strictObject({ a: z.strictObject({ id: zId, version: zVersion }), b: z.strictObject({ id: zId, version: zVersion }), reason: zText(300).default('') }), async (ctx, i) => {
    if (i.a.id === i.b.id) throw invalid('Choose two different tasks');
    const [a, b] = [await getOccurrence(ctx, i.a.id), await getOccurrence(ctx, i.b.id)];
    await occUpdate(ctx.q, 'occurrences', i.a.id, i.a.version, {}, 'task');
    await occUpdate(ctx.q, 'occurrences', i.b.id, i.b.version, {}, 'task');
    const reason = i.reason || 'swap';
    await setAssignees(ctx, a, b.assignees.map((x) => x.id), reason);
    await setAssignees(ctx, b, a.assignees.map((x) => x.id), reason);
    return { ok: true };
  }),

  /** One-tap record for simple routine work. Idempotent: repeating the request returns the recorded state. */
  'occurrences.complete': mutation(WRITERS, z.strictObject({ id: zId, note: zText(1000).default(''), clientRequestId: zRequestId.optional() }), async (ctx, i) => {
    const occ = await getOccurrence(ctx, i.id);
    if (occ.status === 'done') return { id: occ.id, version: occ.version, status: occ.status, already: true };
    if (!occ.published) throw badState('This task is not published yet');
    if (occ.status === 'skipped') throw badState('This task was skipped');
    if (occ.day > ctx.today) throw badState('A future task cannot be recorded yet');
    if (occ.templateId) throw badState('This task is recorded by completing its checklist');
    const row = await occUpdate<{ id: string; version: number }>(ctx.q, 'occurrences', occ.id, occ.version, { status: 'done', completed_at: ctx.now.toISOString(), completed_by: ctx.actor.id, note: i.note, client_request_id: i.clientRequestId }, 'task');
    await logEvent(ctx, occ.id, 'complete', { late: occ.day < ctx.today });
    return { id: row.id, version: row.version, status: 'done' as const, already: false };
  }),

  'occurrences.skip': mutation(STAFF, z.strictObject({ id: zId, version: zVersion, reason: zText(300).min(1) }), async (ctx, i) => {
    const occ = await getOccurrence(ctx, i.id);
    if (occ.status !== 'planned') throw badState('Only planned tasks can be skipped');
    const row = await occUpdate<{ id: string; version: number }>(ctx.q, 'occurrences', i.id, i.version, { status: 'skipped', note: i.reason }, 'task');
    await logEvent(ctx, i.id, 'skip', { reason: i.reason });
    return { id: row.id, version: row.version };
  }),

  /** Undo a record or a skip (leaders). The history keeps both the original entry and the reopening. */
  'occurrences.reopen': mutation(STAFF, z.strictObject({ id: zId, version: zVersion, reason: zText(300).min(1) }), async (ctx, i) => {
    const occ = await getOccurrence(ctx, i.id);
    if (occ.status === 'planned') throw badState('This task is already open');
    if (occ.inspectionId) throw badState('Correct the checklist instead of reopening the task');
    const row = await occUpdate<{ id: string; version: number }>(ctx.q, 'occurrences', i.id, i.version, { status: 'planned', completed_at: null, completed_by: null }, 'task');
    await logEvent(ctx, i.id, 'reopen', { reason: i.reason, previous: occ.status });
    return { id: row.id, version: row.version };
  }),
};
