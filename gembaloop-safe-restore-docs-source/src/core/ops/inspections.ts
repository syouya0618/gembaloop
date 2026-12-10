import { z } from 'zod';
import { can, evaluateInspection, type Answer, type Category, type InspectionSummary, type Result, type TemplateItem, type TemplateSettings } from '../domain/rules';
import { AppError, badState, forbidden, invalid, notFound } from '../errors';
import { createImprovement } from './improvements';
import { ANY, WRITERS, count, deleteBlob, first, insertRow, json, many, must, mutation, notify, occUpdate, query, zDay, zId, zPage, zRequestId, zText, zVersion, type Ctx, type Page } from './kit';

export interface InspectionRow {
  id: string;
  templateId: string;
  templateVersionId: string;
  templateName: string;
  templateVersion: number;
  zoneId: string | null;
  zoneCode: string | null;
  zoneName: string | null;
  status: 'draft' | 'submitted';
  note: string;
  summary: Partial<InspectionSummary> & { results?: Record<string, Result | null> };
  startedBy: string | null;
  startedByName: string | null;
  startedAt: string;
  submittedAt: string | null;
  version: number;
  updatedAt: string;
}

const INSP_SELECT = `
  select s.id, s.template_id, s.template_version_id, v.name as template_name, v.version as template_version, s.zone_id, z.code as zone_code, z.name as zone_name,
         s.status, s.note, s.summary, s.started_by, u.name as started_by_name, s.started_at, s.submitted_at, s.version, s.updated_at
    from gl.inspections s
    join gl.template_versions v on v.id = s.template_version_id
    left join gl.zones z on z.id = s.zone_id
    left join gl.users u on u.id = s.started_by`;

const answerSchema = z.strictObject({
  itemKey: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  result: z.enum(['ok', 'ng', 'na']).nullable(),
  num: z.number().finite().nullable().default(null),
  comment: zText(2000).default(''),
});

const CATEGORY_BY_TEMPLATE: Record<string, Category> = { '5s': '5s', cleaning: '5s', equipment: 'equipment', safety: 'safety', quality: 'quality', other: 'other' };

interface Loaded {
  insp: InspectionRow;
  items: TemplateItem[];
  settings: TemplateSettings;
  category: string;
}

async function load(ctx: Pick<Ctx, 'q'>, id: string): Promise<Loaded> {
  const insp = await must<InspectionRow>(ctx.q, 'inspection', `${INSP_SELECT} where s.id = $1`, [id]);
  const v = await must<{ items: TemplateItem[]; settings: TemplateSettings; category: string }>(
    ctx.q,
    'template version',
    `select v.items, v.settings, t.category from gl.template_versions v join gl.templates t on t.id = v.template_id where v.id = $1`,
    [insp.templateVersionId],
  );
  return { insp, items: v.items, settings: { autoRaiseOnNg: v.settings.autoRaiseOnNg ?? true }, category: v.category };
}

const loadAnswers = (ctx: Pick<Ctx, 'q'>, id: string) => many<Answer>(ctx.q, `select item_key, result, num, comment from gl.inspection_answers where inspection_id = $1 order by item_key`, [id]);

async function writeAnswers(ctx: Ctx, id: string, items: TemplateItem[], answers: z.output<typeof answerSchema>[]): Promise<void> {
  const keys = new Set(items.map((i) => i.key));
  for (const a of answers) {
    if (!keys.has(a.itemKey)) throw invalid(`Unknown checklist item: ${a.itemKey}`);
    await ctx.q.query(
      `insert into gl.inspection_answers (inspection_id, item_key, result, num, comment, updated_at) values ($1, $2, $3, $4, $5, now())
       on conflict (inspection_id, item_key) do update set result = excluded.result, num = excluded.num, comment = excluded.comment, updated_at = now()`,
      [id, a.itemKey, a.result, a.num, a.comment],
    );
  }
}

async function photoCounts(ctx: Pick<Ctx, 'q'>, id: string): Promise<Record<string, number>> {
  const rows = await ctx.q.query<{ item_key: string; n: number }>(`select item_key, count(*)::int as n from gl.attachments where owner_type = 'inspection' and owner_id = $1 and item_key is not null group by item_key`, [id]);
  return Object.fromEntries(rows.map((r) => [r.item_key, Number(r.n)]));
}

function assertMayRecord(ctx: Pick<Ctx, 'actor'>, insp: InspectionRow): void {
  if (!can.record(ctx.actor)) throw forbidden();
  if (insp.startedBy !== ctx.actor.id && !can.manageWork(ctx.actor)) throw forbidden('Only the person who started this checklist or a leader can change it');
}

/** Registers a corrective action for one checklist item, keeping the evidence link. Deduplicated per (inspection, item). */
async function raiseForItem(ctx: Ctx, l: Loaded, item: TemplateItem, comment: string, extra: { title?: string; assigneeId?: string | null; dueDate?: string | null; priority?: 'low' | 'medium' | 'high' } = {}) {
  // Same item NG again in the same zone after an earlier action: link it as a recurrence so it is visible in reports.
  const previous = await first<{ id: string }>(
    ctx.q,
    `select i.id from gl.improvements i join gl.inspections s on s.id = i.source_inspection_id
      where s.template_id = $1 and i.source_item_key = $2 and i.zone_id is not distinct from $3 and s.id <> $4
      order by i.created_at desc limit 1`,
    [l.insp.templateId, item.key, l.insp.zoneId, l.insp.id],
  );
  const prefix = l.insp.zoneCode ? `${l.insp.zoneCode}: ` : '';
  return createImprovement(ctx, {
    title: (extra.title ?? `${prefix}${item.label}`).slice(0, 160),
    description: comment,
    priority: extra.priority ?? 'medium',
    category: CATEGORY_BY_TEMPLATE[l.category] ?? 'other',
    zoneId: l.insp.zoneId,
    assigneeId: extra.assigneeId ?? null,
    dueDate: extra.dueDate ?? null,
    sourceInspectionId: l.insp.id,
    sourceItemKey: item.key,
    recurrenceOf: previous?.id ?? null,
  });
}

async function finalize(ctx: Ctx, l: Loaded): Promise<{ summary: InspectionSummary; results: Record<string, Result | null>; raised: { id: string; seq: number; itemKey: string; created: boolean }[] }> {
  const answers = await loadAnswers(ctx, l.insp.id);
  const { problems, summary, results } = evaluateInspection(l.items, answers, await photoCounts(ctx, l.insp.id));
  if (problems.length > 0) throw new AppError('VALIDATION', 'The checklist is incomplete', { problems });
  const raised = [];
  if (l.settings.autoRaiseOnNg) {
    for (const item of l.items) {
      if (results[item.key] !== 'ng') continue;
      const r = await raiseForItem(ctx, l, item, answers.find((a) => a.itemKey === item.key)?.comment ?? '');
      raised.push({ ...r, itemKey: item.key });
    }
  }
  return { summary, results, raised };
}

export const inspectionOps = {
  /**
   * Starts (or resumes) a checklist. The template version is fixed here: later edits to the template
   * never change a checklist that is already running or recorded.
   */
  'inspections.start': mutation(WRITERS, z.strictObject({ templateId: zId.optional(), zoneId: zId.nullable().default(null), occurrenceId: zId.optional(), clientRequestId: zRequestId }), async (ctx, i) => {
    const dup = await first<{ id: string }>(ctx.q, `select id from gl.inspections where client_request_id = $1`, [i.clientRequestId]);
    if (dup) return { id: dup.id, resumed: true };
    let templateId = i.templateId ?? null;
    let zoneId = i.zoneId;
    if (i.occurrenceId) {
      const occ = await must<{ id: string; day: string; status: string; published: boolean; inspectionId: string | null; templateId: string | null; zoneId: string | null; version: number }>(
        ctx.q,
        'task',
        `select o.id, o.day, o.status, o.published, o.inspection_id, d.template_id, d.zone_id, o.version from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id where o.id = $1`,
        [i.occurrenceId],
      );
      if (occ.inspectionId) return { id: occ.inspectionId, resumed: true };
      if (!occ.templateId) throw badState('This task has no checklist');
      if (!occ.published || occ.status !== 'planned') throw badState('This task is not open');
      if (occ.day > ctx.today) throw badState('A future task cannot be started yet');
      templateId = occ.templateId;
      zoneId = occ.zoneId;
    } else if (templateId) {
      const mine = await first<{ id: string }>(
        ctx.q,
        `select id from gl.inspections where status = 'draft' and started_by = $1 and template_id = $2 and zone_id is not distinct from $3
            and not exists (select 1 from gl.occurrences o where o.inspection_id = gl.inspections.id) order by started_at desc limit 1`,
        [ctx.actor.id, templateId, zoneId],
      );
      if (mine) return { id: mine.id, resumed: true };
    }
    if (!templateId) throw invalid('Choose a checklist template');
    const v = await first<{ id: string }>(
      ctx.q,
      `select v.id from gl.templates t join gl.template_versions v on v.template_id = t.id and v.version = t.current_version where t.id = $1 and not t.archived`,
      [templateId],
    );
    if (!v) throw badState('This checklist has no published version');
    const row = await insertRow<{ id: string }>(ctx.q, 'inspections', { template_id: templateId, template_version_id: v.id, zone_id: zoneId, started_by: ctx.actor.id, client_request_id: i.clientRequestId });
    if (i.occurrenceId) {
      // Two people starting the same task at the same moment: only one checklist may be attached to it.
      const linked = await ctx.q.query(`update gl.occurrences set inspection_id = $2, version = version + 1 where id = $1 and inspection_id is null returning id`, [i.occurrenceId, row.id]);
      if (linked.length === 0) {
        await ctx.q.query(`delete from gl.inspections where id = $1`, [row.id]);
        const other = await first<{ inspectionId: string | null }>(ctx.q, `select inspection_id from gl.occurrences where id = $1`, [i.occurrenceId]);
        if (!other?.inspectionId) throw badState('This task is not open');
        return { id: other.inspectionId, resumed: true };
      }
    }
    return { id: row.id, resumed: false };
  }),

  'inspections.get': query(ANY, z.strictObject({ id: zId }), async (ctx, i) => {
    const l = await load(ctx, i.id);
    const answers = await loadAnswers(ctx, i.id);
    const raised = await many<{ id: string; seq: number; title: string; status: string; sourceItemKey: string }>(ctx.q, `select id, seq, title, status, source_item_key from gl.improvements where source_inspection_id = $1 order by seq`, [i.id]);
    // Carry-over: what is still open in this zone, and which items came back after an earlier action.
    const carryOver = l.insp.zoneId
      ? await many<{ id: string; seq: number; title: string; status: string; dueDate: string | null; overdue: boolean; sourceItemKey: string | null; sameTemplate: boolean; recurrence: boolean }>(
          ctx.q,
          `select i.id, i.seq, i.title, i.status, i.due_date, coalesce(i.due_date < $2::date, false) as overdue, i.source_item_key,
                  coalesce(s.template_id = $3, false) as same_template, (i.recurrence_of is not null or i.reopened_count > 0) as recurrence
             from gl.improvements i left join gl.inspections s on s.id = i.source_inspection_id
            where i.zone_id = $1 and i.status <> 'done' and i.source_inspection_id is distinct from $4
            order by i.due_date nulls last, i.seq limit 20`,
          [l.insp.zoneId, ctx.today, l.insp.templateId, i.id],
        )
      : [];
    const revisions = await many<{ id: string; reason: string; at: string; actorName: string | null; before: unknown; after: unknown }>(
      ctx.q,
      `select r.id, r.reason, r.at, u.name as actor_name, r.before, r.after from gl.inspection_revisions r left join gl.users u on u.id = r.actor_id where r.inspection_id = $1 order by r.at`,
      [i.id],
    );
    const occurrence = await first<{ id: string; title: string; day: string }>(ctx.q, `select o.id, d.title, o.day from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id where o.inspection_id = $1`, [i.id]);
    return {
      inspection: l.insp,
      items: l.items,
      settings: l.settings,
      answers,
      raised,
      carryOver,
      revisions,
      occurrence: occurrence ?? null,
      mayEdit: can.record(ctx.actor) && (l.insp.startedBy === ctx.actor.id || can.manageWork(ctx.actor)),
    };
  }),

  /** Saves progress. Nothing is validated as complete here: an unanswered item stays unanswered (never "OK"). */
  'inspections.saveDraft': mutation(WRITERS, z.strictObject({ id: zId, version: zVersion, answers: z.array(answerSchema).max(100), note: zText(2000).optional() }), async (ctx, i) => {
    const l = await load(ctx, i.id);
    assertMayRecord(ctx, l.insp);
    if (l.insp.status !== 'draft') throw badState('This checklist is already submitted; use a correction instead');
    const row = await occUpdate<{ id: string; version: number }>(ctx.q, 'inspections', i.id, i.version, { note: i.note }, 'inspection');
    await writeAnswers(ctx, i.id, l.items, i.answers);
    return { id: row.id, version: row.version };
  }),

  'inspections.submit': mutation(WRITERS, z.strictObject({ id: zId, version: zVersion, answers: z.array(answerSchema).max(100).optional(), note: zText(2000).optional() }), async (ctx, i) => {
    const l = await load(ctx, i.id);
    assertMayRecord(ctx, l.insp);
    if (l.insp.status !== 'draft') throw badState('This checklist is already submitted');
    if (i.answers) await writeAnswers(ctx, i.id, l.items, i.answers);
    const fin = await finalize(ctx, l);
    const row = await occUpdate<{ id: string; version: number }>(
      ctx.q,
      'inspections',
      i.id,
      i.version,
      { status: 'submitted', submitted_at: ctx.now.toISOString(), submitted_by: ctx.actor.id, summary: json({ ...fin.summary, results: fin.results }), note: i.note },
      'inspection',
    );
    await ctx.q.query(
      `update gl.occurrences set status = 'done', completed_at = $2, completed_by = $3, version = version + 1 where inspection_id = $1 and status = 'planned'`,
      [i.id, ctx.now.toISOString(), ctx.actor.id],
    );
    await ctx.q.query(
      `insert into gl.occurrence_events (occurrence_id, actor_id, kind, detail) select o.id, $2, 'complete', jsonb_build_object('inspectionId', $3::text) from gl.occurrences o where o.inspection_id = $1`,
      [i.id, ctx.actor.id, i.id],
    );
    if (fin.summary.ng > 0) {
      const leaders = await many<{ id: string }>(ctx.q, `select id from gl.users where status = 'active' and role in ('admin', 'leader')`);
      for (const u of leaders) await notify(ctx, u.id, 'inspection_ng', { template: l.insp.templateName, zone: l.insp.zoneCode, ng: fin.summary.ng }, `/inspections/${i.id}`, `insp-ng:${i.id}`);
    }
    return { id: row.id, version: row.version, summary: fin.summary, raised: fin.raised };
  }),

  /** Post-submission correction. The original answers are kept in the revision history together with the reason. */
  'inspections.correct': mutation(WRITERS, z.strictObject({ id: zId, version: zVersion, reason: zText(500).min(1), answers: z.array(answerSchema).min(1).max(100) }), async (ctx, i) => {
    const l = await load(ctx, i.id);
    assertMayRecord(ctx, l.insp);
    if (l.insp.status !== 'submitted') throw badState('Only a submitted checklist can be corrected');
    const before = { answers: await loadAnswers(ctx, i.id), summary: l.insp.summary };
    await writeAnswers(ctx, i.id, l.items, i.answers);
    const fin = await finalize(ctx, l);
    const summary = { ...fin.summary, results: fin.results };
    const row = await occUpdate<{ id: string; version: number }>(ctx.q, 'inspections', i.id, i.version, { summary: json(summary) }, 'inspection');
    await insertRow(ctx.q, 'inspection_revisions', { inspection_id: i.id, actor_id: ctx.actor.id, reason: i.reason, before: json(before), after: json({ answers: await loadAnswers(ctx, i.id), summary }) });
    return { id: row.id, version: row.version, summary: fin.summary, raised: fin.raised };
  }),

  /** Manual "register a corrective action" from one checklist item (works for drafts too). */
  'inspections.raise': mutation(
    WRITERS,
    z.strictObject({ id: zId, itemKey: z.string().max(40), title: zText(160).optional(), assigneeId: zId.nullable().optional(), dueDate: zDay.nullable().optional(), priority: z.enum(['low', 'medium', 'high']).optional() }),
    async (ctx, i) => {
      const l = await load(ctx, i.id);
      const item = l.items.find((it) => it.key === i.itemKey);
      if (!item) throw notFound('checklist item');
      const answer = (await loadAnswers(ctx, i.id)).find((a) => a.itemKey === i.itemKey);
      return raiseForItem(ctx, l, item, answer?.comment ?? '', { title: i.title || undefined, assigneeId: i.assigneeId, dueDate: i.dueDate, priority: i.priority });
    },
  ),

  /** Discards an unsubmitted draft (and frees its task so it can be started again). */
  'inspections.discard': mutation(WRITERS, z.strictObject({ id: zId }), async (ctx, i) => {
    const l = await load(ctx, i.id);
    assertMayRecord(ctx, l.insp);
    if (l.insp.status !== 'draft') throw badState('Submitted checklists are records and cannot be deleted');
    const blobs = await many<{ storageKey: string }>(ctx.q, `delete from gl.attachments where owner_type = 'inspection' and owner_id = $1 returning storage_key`, [i.id]);
    for (const b of blobs) await deleteBlob(ctx, b.storageKey);
    await ctx.q.query(`delete from gl.inspections where id = $1`, [i.id]);
    return { ok: true };
  }),

  'inspections.list': query(
    ANY,
    zPage.extend({ zoneId: zId.optional(), templateId: zId.optional(), status: z.enum(['draft', 'submitted']).optional(), from: zDay.optional(), to: zDay.optional(), ngOnly: z.boolean().default(false), mine: z.boolean().default(false) }),
    async (ctx, i): Promise<Page<InspectionRow>> => {
      const params = [i.zoneId ?? null, i.templateId ?? null, i.status ?? null, i.from ?? null, i.to ?? null, i.ngOnly, i.mine ? ctx.actor.id : null];
      const where = `($1::uuid is null or s.zone_id = $1) and ($2::uuid is null or s.template_id = $2) and ($3::text is null or s.status = $3)
        and ($4::date is null or coalesce(s.submitted_at, s.started_at)::date >= $4) and ($5::date is null or coalesce(s.submitted_at, s.started_at)::date <= $5)
        and (not $6 or coalesce((s.summary ->> 'ng')::int, 0) > 0) and ($7::uuid is null or s.started_by = $7)`;
      const total = await count(ctx.q, `select count(*)::int as n from gl.inspections s where ${where}`, params);
      const data = await many<InspectionRow>(ctx.q, `${INSP_SELECT} where ${where} order by coalesce(s.submitted_at, s.started_at) desc, s.id limit $8 offset $9`, [...params, i.pageSize, (i.page - 1) * i.pageSize]);
      return { data, page: i.page, pageSize: i.pageSize, total };
    },
  ),
};
