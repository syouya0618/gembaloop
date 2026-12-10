import { z } from 'zod';
import { randomCode, sha256Hex, uuid } from '../crypto';
import type { Queryable } from '../db';
import { addDays, diffDays, type Day } from '../domain/dates';
import { can, rate, toCsv } from '../domain/rules';
import { invalid } from '../errors';
import { listZones, type MapRow } from './places';
import { ADMIN, ANY, STAFF, count, first, many, mutation, none, query, zDay, zId, zName, type OrgRow } from './kit';

interface TodayTask {
  id: string;
  title: string;
  kind: string;
  templateId: string | null;
  zoneId: string | null;
  zoneCode: string | null;
  day: Day;
  startTime: string | null;
  status: 'planned' | 'done' | 'skipped';
  inspectionId: string | null;
  version: number;
  assignees: { id: string; name: string }[];
  missed: boolean;
}

const TASK_SELECT = `
  select o.id, d.title, d.kind, d.template_id, d.zone_id, z.code as zone_code, o.day, d.start_time, o.status, o.inspection_id, o.version,
         coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) order by u.name, u.id)
                     from gl.occurrence_assignees a join gl.users u on u.id = a.user_id where a.occurrence_id = o.id), '[]'::jsonb) as assignees,
         (o.status = 'planned' and o.day < $1::date) as missed
    from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id left join gl.zones z on z.id = d.zone_id`;

async function completion(q: Queryable, from: Day, to: Day): Promise<{ total: number; done: number; rate: number | null }> {
  const r = (await q.query<{ total: number; done: number }>(
    `select count(*)::int as total, count(*) filter (where status = 'done')::int as done from gl.occurrences where published and status <> 'skipped' and day between $1 and $2`,
    [from, to],
  ))[0] ?? { total: 0, done: 0 };
  return { total: Number(r.total), done: Number(r.done), rate: rate(Number(r.done), Number(r.total)) };
}

/** Anonymous-by-default board for a wall display. No photos; names only if the organisation allows it. */
export async function kioskBoard(q: Queryable, org: OrgRow, today: Day, now: Date) {
  const zones = await listZones({ q, today }, false);
  const maps = await many<MapRow>(q, `select id, name, width, height, sort, version from gl.floor_maps order by sort, name, id`);
  const tasks = await many<TodayTask>(q, `${TASK_SELECT} where o.day = $1::date and o.published and o.status <> 'skipped' order by d.start_time nulls last, d.title limit 30`, [today]);
  const recent = await many<{ seq: number; title: string; status: string; zoneCode: string | null; updatedAt: string }>(
    q,
    `select i.seq, i.title, i.status, z.code as zone_code, i.updated_at from gl.improvements i left join gl.zones z on z.id = i.zone_id order by i.updated_at desc limit 8`,
  );
  return {
    orgName: org.name,
    today,
    // The server clock at the moment the data was read: the display derives "live" / "stale" from this, never from a fixed label.
    generatedAt: now.toISOString(),
    showNames: org.kioskShowNames,
    completion: await completion(q, today, today),
    unresolved: await count(q, `select count(*)::int as n from gl.improvements where status <> 'done'`),
    overdue: await count(q, `select count(*)::int as n from gl.improvements where status <> 'done' and due_date < $1::date`, [today]),
    zones: zones.map((z) => ({ id: z.id, code: z.code, name: z.name, mapId: z.mapId, shape: z.shape, state: z.state, openCount: z.openCount })),
    maps: maps.map((m) => ({ id: m.id, name: m.name, width: m.width, height: m.height })),
    tasks: tasks.map((t) => ({ id: t.id, title: t.title, zoneCode: t.zoneCode, startTime: t.startTime, status: t.status, assignees: org.kioskShowNames ? t.assignees.map((a) => a.name) : [] })),
    recent,
  };
}

const reportInput = z.strictObject({ from: zDay, to: zDay, zoneId: zId.optional(), teamId: zId.optional() });

function checkRange(from: Day, to: Day): void {
  if (to < from || diffDays(to, from) > 366) throw invalid('Report range must be 1 to 367 days');
}

export const insightOps = {
  /**
   * Home screen. Everything is aggregated on the server in one round trip.
   * Workers get their own work first; leaders and admins additionally get the site-wide lists.
   */
  'home.summary': query(ANY, none, async (ctx) => {
    const today = ctx.today;
    const manager = can.manageWork(ctx.actor);
    const mine = await many<TodayTask>(
      ctx.q,
      `${TASK_SELECT} where o.published and o.status <> 'skipped' and o.day between $2::date and $1::date
          and (o.day = $1::date or o.status = 'planned')
          and exists (select 1 from gl.occurrence_assignees a where a.occurrence_id = o.id and a.user_id = $3)
        order by o.day, d.start_time nulls last, d.title limit 30`,
      [today, addDays(today, -7), ctx.actor.id],
    );
    const all = manager ? await many<TodayTask>(ctx.q, `${TASK_SELECT} where o.day = $1::date and o.published and o.status <> 'skipped' order by d.start_time nulls last, d.title limit 30`, [today]) : null;
    const counts = (await ctx.q.query<{ unresolved: number; overdue: number; review: number; recurring: number }>(
      `select count(*) filter (where status <> 'done')::int as unresolved,
              count(*) filter (where status <> 'done' and due_date < $1::date)::int as overdue,
              count(*) filter (where status = 'review')::int as review,
              count(*) filter (where status <> 'done' and (recurrence_of is not null or reopened_count > 0))::int as recurring
         from gl.improvements`,
      [today],
    ))[0];
    const recent = await many<{ id: string; seq: number; title: string; status: string; priority: string; zoneCode: string | null; overdue: boolean; updatedAt: string }>(
      ctx.q,
      `select i.id, i.seq, i.title, i.status, i.priority, z.code as zone_code, coalesce(i.status <> 'done' and i.due_date < $1::date, false) as overdue, i.updated_at
         from gl.improvements i left join gl.zones z on z.id = i.zone_id order by i.updated_at desc limit 6`,
      [today],
    );
    const myImprovements = await many<{ id: string; seq: number; title: string; status: string; dueDate: Day | null; overdue: boolean }>(
      ctx.q,
      `select id, seq, title, status, due_date, coalesce(due_date < $1::date, false) as overdue from gl.improvements where assignee_id = $2 and status <> 'done' order by due_date nulls last, seq limit 6`,
      [today, ctx.actor.id],
    );
    const missed7 = await count(ctx.q, `select count(*)::int as n from gl.occurrences where published and status = 'planned' and day between $1 and $2`, [addDays(today, -7), addDays(today, -1)]);
    return {
      today,
      role: ctx.actor.role,
      completion: await completion(ctx.q, today, today),
      unresolved: Number(counts?.unresolved ?? 0),
      overdue: Number(counts?.overdue ?? 0),
      reviewWaiting: Number(counts?.review ?? 0),
      recurring: Number(counts?.recurring ?? 0),
      missedLast7Days: missed7,
      mine,
      all,
      recent,
      myImprovements,
      zones: await listZones(ctx, false),
      maps: await many<MapRow>(ctx.q, `select id, name, width, height, background_id, sort, version from gl.floor_maps order by sort, name, id`),
    };
  }),

  /** Period report. Rates use real denominators; a zero denominator is reported as null ("not applicable"). */
  'reports.summary': query(ANY, reportInput, async (ctx, i) => {
    checkRange(i.from, i.to);
    const upTo = i.to < ctx.today ? i.to : ctx.today;
    const p = [i.from, i.to, i.zoneId ?? null, i.teamId ?? null];
    const occWhere = `o.published and o.day between $1 and $2 and ($3::uuid is null or d.zone_id = $3)
      and ($4::uuid is null or exists (select 1 from gl.occurrence_assignees a join gl.team_members tm on tm.user_id = a.user_id where a.occurrence_id = o.id and tm.team_id = $4))`;
    const impWhere = `($3::uuid is null or i.zone_id = $3) and ($4::uuid is null or exists (select 1 from gl.team_members tm where tm.user_id = i.assignee_id and tm.team_id = $4))`;
    const insWhere = `s.status = 'submitted' and s.submitted_at::date between $1 and $2 and ($3::uuid is null or s.zone_id = $3)
      and ($4::uuid is null or exists (select 1 from gl.team_members tm where tm.user_id = s.started_by and tm.team_id = $4))`;

    const t = (await ctx.q.query<{ total: number; done: number; missed: number; skipped: number }>(
      `select count(*) filter (where o.status <> 'skipped' and o.day <= $5::date)::int as total,
              count(*) filter (where o.status = 'done')::int as done,
              count(*) filter (where o.status = 'planned' and o.day < $6::date)::int as missed,
              count(*) filter (where o.status = 'skipped')::int as skipped
         from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id where ${occWhere}`,
      [...p, upTo, ctx.today],
    ))[0] ?? { total: 0, done: 0, missed: 0, skipped: 0 };
    const byDay = await many<{ day: Day; total: number; done: number }>(
      ctx.q,
      `select o.day, count(*) filter (where o.status <> 'skipped')::int as total, count(*) filter (where o.status = 'done')::int as done
         from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id where ${occWhere} and o.day <= $5::date group by o.day order by o.day`,
      [...p, upTo],
    );
    const ins = (await ctx.q.query<{ n: number; ok: number; ng: number; na: number }>(
      `select count(*)::int as n, coalesce(sum((s.summary ->> 'ok')::int), 0)::int as ok, coalesce(sum((s.summary ->> 'ng')::int), 0)::int as ng, coalesce(sum((s.summary ->> 'na')::int), 0)::int as na
         from gl.inspections s where ${insWhere}`,
      p,
    ))[0] ?? { n: 0, ok: 0, ng: 0, na: 0 };
    const imp = (await ctx.q.query<{ created: number; completed: number; open: number; overdue: number; avg_days: number | null; recurrences: number }>(
      `select count(*) filter (where i.created_at::date between $1 and $2)::int as created,
              count(*) filter (where i.completed_at::date between $1 and $2)::int as completed,
              count(*) filter (where i.status <> 'done')::int as open,
              count(*) filter (where i.status <> 'done' and i.due_date < $5::date)::int as overdue,
              (avg(extract(epoch from (i.completed_at - i.created_at)) / 86400.0) filter (where i.completed_at::date between $1 and $2))::float8 as avg_days,
              count(*) filter (where i.created_at::date between $1 and $2 and (i.recurrence_of is not null or i.reopened_count > 0))::int as recurrences
         from gl.improvements i where ${impWhere}`,
      [...p, ctx.today],
    ))[0];
    const byZone = await many<{ zoneId: string; code: string; name: string; tasksTotal: number; tasksDone: number; ng: number; created: number; open: number }>(
      ctx.q,
      `select z.id as zone_id, z.code, z.name,
              (select count(*)::int from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id where d.zone_id = z.id and o.published and o.status <> 'skipped' and o.day between $1 and $5::date) as tasks_total,
              (select count(*)::int from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id where d.zone_id = z.id and o.published and o.status = 'done' and o.day between $1 and $2) as tasks_done,
              (select coalesce(sum((s.summary ->> 'ng')::int), 0)::int from gl.inspections s where s.zone_id = z.id and s.status = 'submitted' and s.submitted_at::date between $1 and $2) as ng,
              (select count(*)::int from gl.improvements i where i.zone_id = z.id and i.created_at::date between $1 and $2) as created,
              (select count(*)::int from gl.improvements i where i.zone_id = z.id and i.status <> 'done') as open
         from gl.zones z where z.active and ($3::uuid is null or z.id = $3) and ($4::uuid is null or true) order by z.code`,
      [...p, upTo],
    );
    const byCategory = await many<{ category: string; created: number; completed: number }>(
      ctx.q,
      `select i.category, count(*) filter (where i.created_at::date between $1 and $2)::int as created, count(*) filter (where i.completed_at::date between $1 and $2)::int as completed
         from gl.improvements i where ${impWhere} group by i.category order by i.category`,
      p,
    );
    // Per-person figures are personal data: leaders and admins only.
    const byMember = can.seeNames(ctx.actor)
      ? await many<{ userId: string; name: string; total: number; done: number }>(
          ctx.q,
          `select u.id as user_id, u.name, count(*) filter (where o.status <> 'skipped')::int as total, count(*) filter (where o.status = 'done')::int as done
             from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id join gl.occurrence_assignees a on a.occurrence_id = o.id join gl.users u on u.id = a.user_id
            where ${occWhere} and o.day <= $5::date group by u.id, u.name order by u.name`,
          [...p, upTo],
        )
      : null;
    return {
      range: { from: i.from, to: i.to },
      tasks: { total: Number(t.total), done: Number(t.done), missed: Number(t.missed), skipped: Number(t.skipped), rate: rate(Number(t.done), Number(t.total)) },
      byDay: byDay.map((d) => ({ ...d, rate: rate(d.done, d.total) })),
      inspections: { count: Number(ins.n), ok: Number(ins.ok), ng: Number(ins.ng), na: Number(ins.na), ngRate: rate(Number(ins.ng), Number(ins.ok) + Number(ins.ng)) },
      improvements: {
        created: Number(imp?.created ?? 0),
        completed: Number(imp?.completed ?? 0),
        open: Number(imp?.open ?? 0),
        overdue: Number(imp?.overdue ?? 0),
        avgDaysToClose: imp?.avg_days === null || imp?.avg_days === undefined ? null : Math.round(Number(imp.avg_days) * 10) / 10,
        recurrences: Number(imp?.recurrences ?? 0),
      },
      byZone: byZone.map((z) => ({ ...z, rate: rate(z.tasksDone, z.tasksTotal) })),
      byCategory,
      byMember,
    };
  }),

  /** CSV / JSON export. Audited. Names are included only for leaders and admins; CSV cells are neutralised against formula injection. */
  'reports.export': mutation(ANY, reportInput.extend({ dataset: z.enum(['tasks', 'inspections', 'improvements']), format: z.enum(['csv', 'json']) }), async (ctx, i) => {
    checkRange(i.from, i.to);
    const names = can.seeNames(ctx.actor);
    const p = [i.from, i.to, i.zoneId ?? null];
    // Same team filter as the on-screen summary, so an export always matches the report it was made from.
    const team = i.teamId ?? null;
    let rows: Record<string, unknown>[];
    if (i.dataset === 'tasks') {
      rows = await ctx.q.query(
        `select o.day::text as day, d.title, d.kind, z.code as zone, o.status, (o.status = 'planned' and o.day < $4::date) as not_recorded, o.completed_at,
                ${names ? `(select string_agg(u.name, ' / ' order by u.name) from gl.occurrence_assignees a join gl.users u on u.id = a.user_id where a.occurrence_id = o.id)` : `null`} as assignees, o.note
           from gl.occurrences o join gl.task_defs d on d.id = o.task_def_id left join gl.zones z on z.id = d.zone_id
          where o.published and o.day between $1 and $2 and ($3::uuid is null or d.zone_id = $3)
            and ($5::uuid is null or exists (select 1 from gl.occurrence_assignees a join gl.team_members tm on tm.user_id = a.user_id where a.occurrence_id = o.id and tm.team_id = $5))
          order by o.day, d.title limit 5000`,
        [...p, ctx.today, team],
      );
    } else if (i.dataset === 'inspections') {
      rows = await ctx.q.query(
        `select s.submitted_at, v.name as checklist, v.version as checklist_version, z.code as zone, it.value ->> 'label' as item, a.result, a.num, a.comment,
                ${names ? 'u.name' : 'null'} as recorded_by
           from gl.inspections s join gl.template_versions v on v.id = s.template_version_id
           cross join lateral jsonb_array_elements(v.items) it
           left join gl.inspection_answers a on a.inspection_id = s.id and a.item_key = it.value ->> 'key'
           left join gl.zones z on z.id = s.zone_id left join gl.users u on u.id = s.started_by
          where s.status = 'submitted' and s.submitted_at::date between $1 and $2 and ($3::uuid is null or s.zone_id = $3)
            and ($4::uuid is null or exists (select 1 from gl.team_members tm where tm.user_id = s.started_by and tm.team_id = $4))
          order by s.submitted_at, s.id limit 5000`,
        [...p, team],
      );
    } else {
      rows = await ctx.q.query(
        `select i.seq, i.title, i.status, i.priority, i.category, z.code as zone, i.due_date::text as due_date, i.created_at, i.completed_at, i.reopened_count,
                (i.recurrence_of is not null) as recurrence, ${names ? 'ua.name' : 'null'} as assignee, i.action_taken
           from gl.improvements i left join gl.zones z on z.id = i.zone_id left join gl.users ua on ua.id = i.assignee_id
          where i.created_at::date between $1 and $2 and ($3::uuid is null or i.zone_id = $3)
            and ($4::uuid is null or exists (select 1 from gl.team_members tm where tm.user_id = i.assignee_id and tm.team_id = $4))
          order by i.seq limit 5000`,
        [...p, team],
      );
    }
    const filename = `gemba-loop-${i.dataset}-${i.from}_${i.to}.${i.format}`;
    if (i.format === 'json') return { filename, mime: 'application/json', content: JSON.stringify({ dataset: i.dataset, from: i.from, to: i.to, rows }, null, 2), rows: rows.length };
    const headers = rows[0] ? Object.keys(rows[0]) : ['no_rows'];
    return { filename, mime: 'text/csv; charset=utf-8', content: toCsv(headers, rows.map((r) => headers.map((h) => r[h]))), rows: rows.length };
  }),

  // ---------------------------------------------------------------- signage
  'kiosk.preview': query(STAFF, none, async (ctx) => kioskBoard(ctx.q, ctx.org, ctx.today, ctx.now)),

  'kiosk.devices': query(ADMIN, none, async (ctx) =>
    many<{ id: string; name: string; pairedAt: string; lastSeenAt: string | null; revokedAt: string | null }>(ctx.q, `select id, name, paired_at, last_seen_at, revoked_at from gl.kiosk_devices order by paired_at desc`),
  ),

  /** Creates a short-lived pairing code to type on the display. The display never receives a user session. */
  'kiosk.pair': mutation(ADMIN, z.strictObject({ name: zName() }), async (ctx, i) => {
    const code = randomCode(8);
    await ctx.q.query(`select gl.purge_expired_pairing_codes()`);
    await ctx.q.query(
      `insert into gl.auth_tokens (id, kind, token_hash, payload, expires_at, created_by) values ($1, 'kiosk_pair', $2, $3::text::jsonb, now() + interval '10 minutes', $4)`,
      [uuid(), await sha256Hex(`kiosk:${code}`), JSON.stringify({ name: i.name }), ctx.actor.id],
    );
    return { code, expiresInMinutes: 10 };
  }),

  'kiosk.revoke': mutation(ADMIN, z.strictObject({ id: zId }), async (ctx, i) => {
    const row = await first<{ id: string }>(ctx.q, `update gl.kiosk_devices set revoked_at = now() where id = $1 and revoked_at is null returning id`, [i.id]);
    return { revoked: Boolean(row) };
  }),
};
