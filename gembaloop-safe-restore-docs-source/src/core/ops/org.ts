import { z } from 'zod';
import { randomToken, sha256Hex, uuid } from '../crypto';
import { isValidTimeZone } from '../domain/dates';
import { can, ROLES, type Role } from '../domain/rules';
import { badState, invalid } from '../errors';
import { replanOpenFuture } from './schedule';
import { ADMIN, ANY, STAFF, audit, count, first, insertRow, many, must, mutation, none, occUpdate, query, zDay, zId, zName, zPage, zVersion, type Page } from './kit';

export interface UserRow {
  id: string;
  login?: string;
  name: string;
  role: Role;
  status: 'pending' | 'active' | 'disabled';
  locale: 'ja' | 'en' | null;
  theme: 'system' | 'dark' | 'light';
  version: number;
  teamIds: string[];
}

export interface TeamRow {
  id: string;
  name: string;
  version: number;
  memberIds: string[];
}

const zLocale = z.enum(['ja', 'en']);

export const orgOps = {
  'session.me': query(ANY, none, async (ctx) => {
    const me = await must<UserRow>(ctx.q, 'user', `select id, login, name, role, status, locale, theme, version from gl.users where id = $1`, [ctx.actor.id]);
    const unread = await count(ctx.q, `select count(*)::int as n from gl.notifications where user_id = $1 and read_at is null`, [ctx.actor.id]);
    return {
      user: me,
      org: {
        name: ctx.org.name,
        timezone: ctx.org.timezone,
        defaultLocale: ctx.org.defaultLocale,
        reviewerSeparation: ctx.org.reviewerSeparation,
        closedWeekdays: ctx.org.closedWeekdays,
      },
      today: ctx.today,
      unread,
      mode: ctx.env.mode,
    };
  }),

  'profile.update': mutation(ANY, z.strictObject({ name: zName().optional(), locale: zLocale.nullable().optional(), theme: z.enum(['system', 'dark', 'light']).optional() }), async (ctx, i) => {
    const sets: string[] = [];
    const params: unknown[] = [ctx.actor.id];
    for (const [k, v] of Object.entries(i)) {
      if (v === undefined) continue;
      params.push(v);
      sets.push(`${k} = $${params.length}`);
    }
    if (sets.length > 0) await ctx.q.query(`update gl.users set ${sets.join(', ')}, version = version + 1 where id = $1`, params);
    return { ok: true };
  }),

  'org.get': query(ADMIN, none, async (ctx) => ctx.org),

  'org.update': mutation(
    ADMIN,
    z.strictObject({
      version: zVersion,
      name: zName(120),
      timezone: z.string().refine(isValidTimeZone, 'Unknown time zone'),
      defaultLocale: zLocale,
      signupEnabled: z.boolean(),
      reviewerSeparation: z.boolean(),
      closedWeekdays: z.array(z.number().int().min(0).max(6)).max(6),
      kioskShowNames: z.boolean(),
    }),
    async (ctx, i) => {
      const rows = await ctx.q.query(
        `update gl.org set name = $2, timezone = $3, default_locale = $4, signup_enabled = $5, reviewer_separation = $6,
                closed_weekdays = $7::text::jsonb, kiosk_show_names = $8, version = version + 1 where version = $1 returning version`,
        [i.version, i.name, i.timezone, i.defaultLocale, i.signupEnabled, i.reviewerSeparation, JSON.stringify([...new Set(i.closedWeekdays)].sort()), i.kioskShowNames],
      );
      if (rows.length === 0) throw badState('Organisation settings were changed by someone else; reload and retry');
      return { ok: true };
    },
  ),

  /** A copied installation (clone, not a restore) must get a new identity so integrations re-map explicitly. */
  'org.regenerateInstanceId': mutation(ADMIN, z.strictObject({ confirm: z.literal('REGENERATE') }), async (ctx) => {
    const row = await must<{ instanceId: string }>(ctx.q, 'organisation', `update gl.org set instance_id = gen_random_uuid(), version = version + 1 returning instance_id`);
    return row;
  }),

  'calendar.list': query(ANY, z.strictObject({ from: zDay, to: zDay }), async (ctx, i) =>
    many<{ day: string; kind: 'holiday' | 'workday'; name: string }>(ctx.q, `select day, kind, name from gl.calendar_days where day between $1 and $2 order by day`, [i.from, i.to]),
  ),

  'calendar.set': mutation(STAFF, z.strictObject({ day: zDay, kind: z.enum(['holiday', 'workday']).nullable(), name: z.string().trim().max(80).default('') }), async (ctx, i) => {
    if (i.day < ctx.today) throw badState('Past days are closed and cannot be changed');
    if (i.kind === null) await ctx.q.query(`delete from gl.calendar_days where day = $1`, [i.day]);
    else
      await ctx.q.query(`insert into gl.calendar_days (day, kind, name) values ($1, $2, $3) on conflict (day) do update set kind = excluded.kind, name = excluded.name`, [i.day, i.kind, i.name]);
    // A closed-day change shifts turns: re-plan the open future (published rotas and manual changes stay).
    const replanned = await replanOpenFuture(ctx);
    return { ok: true, replanned };
  }),

  // ---------------------------------------------------------------- people
  'users.list': query(ANY, z.strictObject({ includeInactive: z.boolean().default(false) }), async (ctx, i) => {
    const admin = can.administer(ctx.actor);
    const rows = await many<UserRow>(
      ctx.q,
      `select u.id, ${admin ? 'u.login,' : ''} u.name, u.role, u.status, u.locale, u.theme, u.version,
              coalesce((select jsonb_agg(tm.team_id order by tm.team_id) from gl.team_members tm where tm.user_id = u.id), '[]'::jsonb) as team_ids
         from gl.users u
        where ($1 or u.status = 'active')
        order by u.name, u.id`,
      [i.includeInactive && admin],
    );
    return rows;
  }),

  'users.update': mutation(ADMIN, z.strictObject({ id: zId, version: zVersion, name: zName(), role: z.enum(ROLES), status: z.enum(['pending', 'active', 'disabled']) }), async (ctx, i) => {
    const row = await occUpdate<UserRow>(ctx.q, 'users', i.id, i.version, { name: i.name, role: i.role, status: i.status }, 'user');
    // No session cleanup needed here: every request re-checks that the account is still active.
    return { id: row.id, version: row.version, status: row.status };
  }),

  /** Creates a pending account and a one-time invite link. The token is returned once and stored only as a hash. */
  'users.invite': mutation(ADMIN, z.strictObject({ login: z.string().trim().toLowerCase().min(3).max(200), name: zName(), role: z.enum(ROLES), teamIds: z.array(zId).max(50).default([]) }), async (ctx, i) => {
    const dup = await first(ctx.q, `select 1 as x from gl.users where lower(login) = $1`, [i.login]);
    if (dup) throw invalid('This login is already registered');
    const user = await insertRow<UserRow>(ctx.q, 'users', { login: i.login, name: i.name, role: i.role, status: 'pending' });
    for (const teamId of i.teamIds) await ctx.q.query(`insert into gl.team_members (team_id, user_id) values ($1, $2)`, [teamId, user.id]);
    const token = await issueToken(ctx, 'invite', user.id, 7 * 24 * 3600);
    return { id: user.id, token, path: `/invite/${token}` };
  }),

  /** One-time password-reset link handed over by an admin (no e-mail service is required). */
  'users.resetLink': mutation(ADMIN, z.strictObject({ id: zId }), async (ctx, i) => {
    const user = await must<UserRow>(ctx.q, 'user', `select id, status from gl.users where id = $1`, [i.id]);
    if (user.status === 'disabled') throw badState('Enable the account before issuing a reset link');
    // Reissuing must invalidate every earlier link for this user (a plain DELETE would silently match nothing: see gl.revoke_user_tokens).
    await ctx.q.query(`select gl.revoke_user_tokens($1::uuid)`, [i.id]);
    const kind = user.status === 'pending' ? 'invite' : 'reset';
    const token = await issueToken(ctx, kind, i.id, kind === 'invite' ? 7 * 24 * 3600 : 24 * 3600);
    return { token, path: kind === 'invite' ? `/invite/${token}` : `/reset/${token}` };
  }),

  'teams.list': query(ANY, none, async (ctx) =>
    many<TeamRow>(
      ctx.q,
      `select t.id, t.name, t.version,
              coalesce((select jsonb_agg(tm.user_id order by tm.user_id) from gl.team_members tm where tm.team_id = t.id), '[]'::jsonb) as member_ids
         from gl.teams t order by t.name, t.id`,
    ),
  ),

  'teams.save': mutation(ADMIN, z.strictObject({ id: zId.optional(), version: zVersion.optional(), name: zName(), memberIds: z.array(zId).max(500) }), async (ctx, i) => {
    const team =
      i.id && i.version
        ? await occUpdate<TeamRow>(ctx.q, 'teams', i.id, i.version, { name: i.name }, 'team')
        : await insertRow<TeamRow>(ctx.q, 'teams', { name: i.name });
    await ctx.q.query(`delete from gl.team_members where team_id = $1`, [team.id]);
    for (const userId of new Set(i.memberIds)) await ctx.q.query(`insert into gl.team_members (team_id, user_id) values ($1, $2)`, [team.id, userId]);
    return { id: team.id, version: team.version };
  }),

  'teams.delete': mutation(ADMIN, z.strictObject({ id: zId }), async (ctx, i) => {
    await ctx.q.query(`delete from gl.teams where id = $1`, [i.id]);
    return { ok: true };
  }),

  // ---------------------------------------------------------------- notifications
  'notifications.list': query(ANY, zPage, async (ctx, i): Promise<Page<{ id: string; kind: string; payload: Record<string, unknown>; link: string | null; readAt: string | null; createdAt: string }>> => {
    const total = await count(ctx.q, `select count(*)::int as n from gl.notifications where user_id = $1`, [ctx.actor.id]);
    const data = await many<{ id: string; kind: string; payload: Record<string, unknown>; link: string | null; readAt: string | null; createdAt: string }>(
      ctx.q,
      `select id, kind, payload, link, read_at, created_at from gl.notifications where user_id = $1 order by created_at desc, id limit $2 offset $3`,
      [ctx.actor.id, i.pageSize, (i.page - 1) * i.pageSize],
    );
    return { data, page: i.page, pageSize: i.pageSize, total };
  }),

  'notifications.read': mutation(ANY, z.strictObject({ id: zId.optional() }), async (ctx, i) => {
    await ctx.q.query(`update gl.notifications set read_at = now() where user_id = $1 and read_at is null and ($2::uuid is null or id = $2)`, [ctx.actor.id, i.id ?? null]);
    return { ok: true };
  }),

  // ---------------------------------------------------------------- audit
  'audit.list': query(ADMIN, zPage.extend({ action: z.string().trim().max(80).optional() }), async (ctx, i) => {
    const where = `($1::text is null or a.action = $1)`;
    const total = await count(ctx.q, `select count(*)::int as n from gl.audit_log a where ${where}`, [i.action ?? null]);
    const data = await many<{ id: number; at: string; actorName: string | null; actorRole: string; action: string; targetType: string | null; targetId: string | null }>(
      ctx.q,
      `select a.id::int as id, a.at, u.name as actor_name, a.actor_role, a.action, a.target_type, a.target_id
         from gl.audit_log a left join gl.users u on u.id = a.actor_id
        where ${where} order by a.id desc limit $2 offset $3`,
      [i.action ?? null, i.pageSize, (i.page - 1) * i.pageSize],
    );
    return { data, page: i.page, pageSize: i.pageSize, total } satisfies Page<unknown>;
  }),
};

async function issueToken(ctx: Parameters<typeof audit>[0], kind: 'invite' | 'reset' | 'kiosk_pair', userId: string | null, ttlSeconds: number, payload: Record<string, unknown> = {}, tokenOverride?: string): Promise<string> {
  const token = tokenOverride ?? randomToken();
  await ctx.q.query(
    `insert into gl.auth_tokens (id, kind, token_hash, user_id, payload, expires_at, created_by) values ($1, $2, $3, $4, $5::text::jsonb, now() + make_interval(secs => $6), $7)`,
    [uuid(), kind, await sha256Hex(token), userId, JSON.stringify(payload), ttlSeconds, ctx.actor.id],
  );
  return token;
}

export { issueToken };
