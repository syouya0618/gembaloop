import { z } from 'zod';
import type { Day } from '../domain/dates';
import { CATEGORIES, IMPROVEMENT_STATUSES, PRIORITIES, can, checkTransition, nextStatuses, type Category, type ImprovementStatus, type Priority } from '../domain/rules';
import { AppError, badState, forbidden } from '../errors';
import { ANY, WRITERS, count, first, like, many, must, mutation, notify, occUpdate, query, zDay, zId, zName, zPage, zRequestId, zText, zVersion, type Ctx, type Page } from './kit';

export interface ImprovementRow {
  id: string;
  seq: number;
  title: string;
  description: string;
  status: ImprovementStatus;
  priority: Priority;
  category: Category;
  zoneId: string | null;
  zoneCode: string | null;
  zoneName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  reporterId: string | null;
  reporterName: string | null;
  dueDate: Day | null;
  overdue: boolean;
  sourceInspectionId: string | null;
  sourceItemKey: string | null;
  recurrenceOf: string | null;
  actionTaken: string;
  reviewNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  completedAt: string | null;
  reopenedCount: number;
  shareTitle: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const IMP_SELECT = `
  select i.id, i.seq, i.title, i.description, i.status, i.priority, i.category, i.zone_id, z.code as zone_code, z.name as zone_name,
         i.assignee_id, ua.name as assignee_name, i.reporter_id, ur.name as reporter_name, i.due_date,
         coalesce(i.status <> 'done' and i.due_date < $1::date, false) as overdue,
         i.source_inspection_id, i.source_item_key, i.recurrence_of, i.action_taken, i.review_note, i.reviewed_by, i.reviewed_at,
         i.completed_at, i.reopened_count, i.share_title, i.version, i.created_at, i.updated_at
    from gl.improvements i
    left join gl.zones z on z.id = i.zone_id
    left join gl.users ua on ua.id = i.assignee_id
    left join gl.users ur on ur.id = i.reporter_id`;

// A missing due date is "not overdue" (coalesce): NULL must not sort ahead of real overdue items.
const ORDER = `order by coalesce(i.status <> 'done' and i.due_date < $1::date, false) desc, case i.priority when 'high' then 0 when 'medium' then 1 else 2 end, i.due_date nulls last, i.seq desc`;

const filterSchema = z.strictObject({
  zoneId: zId.optional(),
  assigneeId: zId.optional(),
  category: z.enum(CATEGORIES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  q: z.string().trim().max(80).optional(),
  from: zDay.optional(),
  to: zDay.optional(),
  overdueOnly: z.boolean().default(false),
  recurrenceOnly: z.boolean().default(false),
});
type Filter = z.output<typeof filterSchema>;

/** Builds the shared WHERE clause. `$1` is always today's date. */
function where(f: Filter, statuses: readonly ImprovementStatus[] | null): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  // Always reference $1 so that every statement built from this clause binds the same parameter list.
  const cond: string[] = ['$1::date is not null'];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    cond.push(sql.replaceAll('?', `$${params.length + 1}`));
  };
  if (statuses) add(`i.status in (select jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(statuses));
  if (f.zoneId) add(`i.zone_id = ?`, f.zoneId);
  if (f.assigneeId) add(`i.assignee_id = ?`, f.assigneeId);
  if (f.category) add(`i.category = ?`, f.category);
  if (f.priority) add(`i.priority = ?`, f.priority);
  if (f.q) add(`(i.title ilike ? or i.description ilike ? or i.action_taken ilike ?)`, like(f.q));
  if (f.from) add(`i.created_at::date >= ?::date`, f.from);
  if (f.to) add(`i.created_at::date <= ?::date`, f.to);
  if (f.overdueOnly) cond.push(`(i.status <> 'done' and i.due_date < $1::date)`);
  if (f.recurrenceOnly) cond.push(`(i.recurrence_of is not null or i.reopened_count > 0)`);
  return { sql: cond.join(' and '), params };
}

export async function getImprovement(ctx: Pick<Ctx, 'q' | 'today'>, id: string): Promise<ImprovementRow> {
  return must<ImprovementRow>(ctx.q, 'improvement', `${IMP_SELECT} where i.id = $2`, [ctx.today, id]);
}

async function logEvent(ctx: Ctx, improvementId: string, kind: string, detail: Record<string, unknown>): Promise<void> {
  await ctx.q.query(`insert into gl.improvement_events (improvement_id, actor_id, kind, detail) values ($1, $2, $3, $4::text::jsonb)`, [improvementId, ctx.actor.id, kind, JSON.stringify(detail)]);
}
export { logEvent as logImprovementEvent };

/** Workers may change only what they reported or own (or pick up something unassigned); leaders and admins may change anything they can see. */
export function assertMayEdit(ctx: Pick<Ctx, 'actor'>, imp: Pick<ImprovementRow, 'assigneeId' | 'reporterId'>): void {
  if (can.manageWork(ctx.actor)) return;
  if (!can.record(ctx.actor)) throw forbidden();
  if (imp.assigneeId === null || imp.assigneeId === ctx.actor.id || imp.reporterId === ctx.actor.id) return;
  throw forbidden('Only the assignee, the reporter or a leader can change this item');
}

export interface NewImprovement {
  title: string;
  description?: string;
  priority?: Priority;
  category?: Category;
  zoneId?: string | null;
  assigneeId?: string | null;
  dueDate?: Day | null;
  sourceInspectionId?: string | null;
  sourceItemKey?: string | null;
  recurrenceOf?: string | null;
  shareTitle?: boolean;
  clientRequestId?: string;
}

/**
 * Creates a corrective action. Idempotent on `clientRequestId` (retries / offline resend) and on
 * (inspection, item) so the same NG can never be registered twice.
 */
export async function createImprovement(ctx: Ctx, n: NewImprovement): Promise<{ id: string; seq: number; created: boolean }> {
  if (n.clientRequestId) {
    const dup = await first<{ id: string; seq: number }>(ctx.q, `select id, seq from gl.improvements where client_request_id = $1`, [n.clientRequestId]);
    if (dup) return { ...dup, created: false };
  }
  if (n.sourceInspectionId && n.sourceItemKey) {
    const dup = await first<{ id: string; seq: number }>(ctx.q, `select id, seq from gl.improvements where source_inspection_id = $1 and source_item_key = $2`, [n.sourceInspectionId, n.sourceItemKey]);
    if (dup) return { ...dup, created: false };
  }
  const row = await first<{ id: string; seq: number }>(
    ctx.q,
    `insert into gl.improvements (title, description, priority, category, zone_id, assignee_id, reporter_id, due_date, source_inspection_id, source_item_key, recurrence_of, share_title, client_request_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id, seq`,
    [n.title, n.description ?? '', n.priority ?? 'medium', n.category ?? '5s', n.zoneId ?? null, n.assigneeId ?? null, ctx.actor.id, n.dueDate ?? null, n.sourceInspectionId ?? null, n.sourceItemKey ?? null, n.recurrenceOf ?? null, n.shareTitle ?? false, n.clientRequestId ?? null],
  );
  if (!row) throw new AppError('FORBIDDEN', 'Not allowed by data policy');
  await logEvent(ctx, row.id, 'create', { sourceInspectionId: n.sourceInspectionId ?? null, sourceItemKey: n.sourceItemKey ?? null, recurrenceOf: n.recurrenceOf ?? null });
  await notify(ctx, n.assigneeId, 'improvement_assigned', { title: n.title, seq: row.seq }, `/improvements/${row.id}`);
  return { ...row, created: true };
}

const editable = z.strictObject({
  title: zName(160),
  description: zText(4000).default(''),
  priority: z.enum(PRIORITIES).default('medium'),
  category: z.enum(CATEGORIES).default('5s'),
  zoneId: zId.nullable().default(null),
  assigneeId: zId.nullable().default(null),
  dueDate: zDay.nullable().default(null),
  shareTitle: z.boolean().default(false),
});

export const improvementOps = {
  /** Kanban: four columns with true totals; each column is capped so the first paint stays light. */
  'improvements.board': query(ANY, filterSchema.extend({ perColumn: z.number().int().min(1).max(100).default(30) }), async (ctx, i) => {
    const { perColumn, ...f } = i;
    const columns = [];
    for (const status of IMPROVEMENT_STATUSES) {
      const w = where(f, [status]);
      const total = await count(ctx.q, `select count(*)::int as n from gl.improvements i where ${w.sql}`, [ctx.today, ...w.params]);
      // Done items: most recently completed first.
      const order = status === 'done' ? 'order by i.completed_at desc nulls last, i.seq desc' : ORDER;
      const cards = await many<ImprovementRow>(ctx.q, `${IMP_SELECT} where ${w.sql} ${order} limit ${perColumn}`, [ctx.today, ...w.params]);
      columns.push({ status, total, cards });
    }
    return { columns };
  }),

  'improvements.list': query(ANY, filterSchema.extend(zPage.shape).extend({ statuses: z.array(z.enum(IMPROVEMENT_STATUSES)).max(4).optional() }), async (ctx, i): Promise<Page<ImprovementRow>> => {
    const { page, pageSize, statuses, ...f } = i;
    const w = where(f, statuses && statuses.length > 0 ? statuses : null);
    const total = await count(ctx.q, `select count(*)::int as n from gl.improvements i where ${w.sql}`, [ctx.today, ...w.params]);
    const n = w.params.length + 1;
    const data = await many<ImprovementRow>(ctx.q, `${IMP_SELECT} where ${w.sql} ${ORDER} limit $${n + 1} offset $${n + 2}`, [ctx.today, ...w.params, pageSize, (page - 1) * pageSize]);
    return { data, page, pageSize, total };
  }),

  /** Open improvements whose due date falls in a range — shown on the schedule calendar next to the tasks. */
  'improvements.due': query(ANY, z.strictObject({ from: zDay, to: zDay }), async (ctx, i) =>
    many<{ id: string; seq: number; title: string; status: ImprovementStatus; dueDate: Day; overdue: boolean; zoneCode: string | null; assigneeName: string | null }>(
      ctx.q,
      `select i.id, i.seq, i.title, i.status, i.due_date, (i.due_date < $1::date) as overdue, z.code as zone_code, u.name as assignee_name
         from gl.improvements i left join gl.zones z on z.id = i.zone_id left join gl.users u on u.id = i.assignee_id
        where i.status <> 'done' and i.due_date between $2 and $3 order by i.due_date, i.seq limit 300`,
      [ctx.today, i.from, i.to],
    ),
  ),

  'improvements.get': query(ANY, z.strictObject({ id: zId }), async (ctx, i) => {
    const improvement = await getImprovement(ctx, i.id);
    const events = await many<{ id: string; kind: string; detail: Record<string, unknown>; at: string; actorName: string | null }>(
      ctx.q,
      `select e.id, e.kind, e.detail, e.at, u.name as actor_name from gl.improvement_events e left join gl.users u on u.id = e.actor_id where e.improvement_id = $1 order by e.at, e.id`,
      [i.id],
    );
    const source = improvement.sourceInspectionId
      ? await first<{ inspectionId: string; templateName: string; submittedAt: string | null; items: { key: string; label: string }[]; comment: string | null }>(
          ctx.q,
          `select s.id as inspection_id, v.name as template_name, s.submitted_at, v.items,
                  (select a.comment from gl.inspection_answers a where a.inspection_id = s.id and a.item_key = $2) as comment
             from gl.inspections s join gl.template_versions v on v.id = s.template_version_id where s.id = $1`,
          [improvement.sourceInspectionId, improvement.sourceItemKey],
        )
      : undefined;
    const previous = improvement.recurrenceOf ? await first<{ id: string; seq: number; title: string; completedAt: string | null }>(ctx.q, `select id, seq, title, completed_at from gl.improvements where id = $1`, [improvement.recurrenceOf]) : undefined;
    const allowedNext = nextStatuses(improvement.status).filter(
      (to) => checkTransition({ from: improvement.status, to, actor: ctx.actor, assigneeId: improvement.assigneeId, reviewerSeparation: ctx.org.reviewerSeparation, actionTaken: improvement.actionTaken || 'x' }).ok,
    );
    return {
      improvement,
      // Reference names logged here have no reliable peer-instance provenance in older
      // records. Keep them in the audit rows, but not in the ordinary history projection.
      events: events.map((event) => {
        if (event.kind !== 'ref') return event;
        const detail = Object.fromEntries(Object.entries(event.detail).map(([kind, value]) => {
          if (!value || typeof value !== 'object' || Array.isArray(value)) return [kind, value];
          return [kind, Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'label'))];
        }));
        return { ...event, detail };
      }),
      source: source ? { inspectionId: source.inspectionId, templateName: source.templateName, submittedAt: source.submittedAt, itemLabel: source.items.find((it) => it.key === improvement.sourceItemKey)?.label ?? null, comment: source.comment } : null,
      previous: previous ?? null,
      allowedNext,
      mayEdit: can.manageWork(ctx.actor) || (can.record(ctx.actor) && (improvement.assigneeId === null || improvement.assigneeId === ctx.actor.id || improvement.reporterId === ctx.actor.id)),
    };
  }),

  'improvements.create': mutation(WRITERS, editable.extend({ recurrenceOf: zId.nullable().default(null), clientRequestId: zRequestId }), async (ctx, i) => createImprovement(ctx, i)),

  'improvements.update': mutation(WRITERS, editable.extend({ id: zId, version: zVersion, actionTaken: zText(4000).default('') }), async (ctx, i) => {
    const before = await getImprovement(ctx, i.id);
    assertMayEdit(ctx, before);
    if (!can.manageWork(ctx.actor) && i.assigneeId !== before.assigneeId && i.assigneeId !== ctx.actor.id) throw forbidden('Workers can only assign an item to themselves');
    const row = await occUpdate<{ id: string; version: number }>(
      ctx.q,
      'improvements',
      i.id,
      i.version,
      { title: i.title, description: i.description, priority: i.priority, category: i.category, zone_id: i.zoneId, assignee_id: i.assigneeId, due_date: i.dueDate, share_title: i.shareTitle, action_taken: i.actionTaken },
      'improvement',
    );
    // Photos are scoped by zone for row-level security: they must follow the record when it moves,
    // otherwise people who could see the old zone would keep access (and the new audience would not get it).
    if (i.zoneId !== before.zoneId) await ctx.q.query(`update gl.attachments set zone_id = $2 where owner_type = 'improvement' and owner_id = $1`, [i.id, i.zoneId]);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of ['title', 'priority', 'category', 'zoneId', 'assigneeId', 'dueDate', 'shareTitle'] as const) if (before[k] !== i[k]) changes[k] = { from: before[k], to: i[k] };
    for (const k of ['description', 'actionTaken'] as const) if (before[k] !== i[k]) changes[k] = { from: null, to: 'edited' };
    if (Object.keys(changes).length > 0) await logEvent(ctx, i.id, 'update', { changes });
    if (i.assigneeId !== before.assigneeId) await notify(ctx, i.assigneeId, 'improvement_assigned', { title: i.title, seq: before.seq }, `/improvements/${i.id}`);
    return { id: row.id, version: row.version };
  }),

  /** open → in_progress → review → done, with reject / reopen. Rules live in `checkTransition` (shared with the demo). */
  'improvements.transition': mutation(WRITERS, z.strictObject({ id: zId, version: zVersion, to: z.enum(IMPROVEMENT_STATUSES), note: zText(2000).default(''), actionTaken: zText(4000).optional() }), async (ctx, i) => {
    const imp = await getImprovement(ctx, i.id);
    const actionTaken = i.actionTaken ?? imp.actionTaken;
    const check = checkTransition({ from: imp.status, to: i.to, actor: ctx.actor, assigneeId: imp.assigneeId, reviewerSeparation: ctx.org.reviewerSeparation, actionTaken });
    if (!check.ok) {
      if (check.reason === 'needs_action') throw badState('Describe the action taken before asking for confirmation', { reason: check.reason });
      if (check.reason === 'reviewer_must_differ') throw new AppError('FORBIDDEN', 'The person who did the work cannot confirm it', { reason: check.reason });
      if (check.reason === 'needs_reviewer_role') throw new AppError('FORBIDDEN', 'A leader or admin must confirm this', { reason: check.reason });
      throw badState(`Cannot move from ${imp.status} to ${i.to}`, { reason: check.reason });
    }
    if (imp.status !== 'review') assertMayEdit(ctx, imp);
    const values: Record<string, unknown> = { status: i.to, action_taken: actionTaken };
    // Picking up unassigned work assigns it to the person who starts it.
    if (i.to === 'in_progress' && imp.assigneeId === null && imp.status === 'open') values.assignee_id = ctx.actor.id;
    if (imp.status === 'review') {
      values.review_note = i.note;
      values.reviewed_by = ctx.actor.id;
      values.reviewed_at = ctx.now.toISOString();
    }
    if (i.to === 'done') values.completed_at = ctx.now.toISOString();
    if (check.reopen) {
      values.completed_at = null;
      values.reopened_count = imp.reopenedCount + 1;
    }
    const row = await occUpdate<{ id: string; version: number }>(ctx.q, 'improvements', i.id, i.version, values, 'improvement');
    await logEvent(ctx, i.id, 'status', { from: imp.status, to: i.to, note: i.note, reopen: check.reopen });
    const link = `/improvements/${i.id}`;
    const payload = { title: imp.title, seq: imp.seq, from: imp.status, to: i.to };
    if (i.to === 'review') {
      const reviewers = await many<{ id: string }>(ctx.q, `select id from gl.users where status = 'active' and role in ('admin', 'leader')`);
      for (const r of reviewers) await notify(ctx, r.id, 'improvement_review', payload, link);
    } else {
      await notify(ctx, imp.assigneeId, 'improvement_status', payload, link);
      if (i.to === 'done') await notify(ctx, imp.reporterId, 'improvement_status', payload, link);
    }
    return { id: row.id, version: row.version, status: i.to };
  }),

  'improvements.comment': mutation(WRITERS, z.strictObject({ id: zId, text: zText(2000).min(1) }), async (ctx, i) => {
    const imp = await getImprovement(ctx, i.id);
    await logEvent(ctx, i.id, 'comment', { text: i.text });
    await notify(ctx, imp.assigneeId, 'improvement_comment', { title: imp.title, seq: imp.seq }, `/improvements/${i.id}`);
    return { ok: true };
  }),
};
