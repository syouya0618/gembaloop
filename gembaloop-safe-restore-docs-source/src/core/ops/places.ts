import QRCode from 'qrcode';
import { z } from 'zod';
import { randomCode } from '../crypto';
import { can, zoneState, type ZoneState } from '../domain/rules';
import { forbidden, notFound } from '../errors';
import { ANY, STAFF, deleteBlob, first, insertRow, json, many, must, mutation, none, occUpdate, query, zId, zName, zVersion, type Ctx } from './kit';

const coord = z.number().finite().min(-100).max(10100);
export const shapeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('rect'), x: coord, y: coord, w: z.number().min(8).max(10000), h: z.number().min(8).max(10000) }),
  z.strictObject({ type: z.literal('poly'), points: z.array(z.tuple([coord, coord])).min(3).max(40) }),
]);
export type Shape = z.infer<typeof shapeSchema>;

export interface ZoneRow {
  id: string;
  code: string;
  name: string;
  kind: 'area' | 'equipment';
  parentId: string | null;
  mapId: string | null;
  shape: Shape | null;
  qrCode: string;
  active: boolean;
  version: number;
  teamIds: string[];
  openCount: number;
  overdueCount: number;
  highOpenCount: number;
  lastInspectedAt: string | null;
  lastNg: number | null;
  updatedAt: string;
  state: ZoneState;
}

export interface MapRow {
  id: string;
  name: string;
  width: number;
  height: number;
  backgroundId: string | null;
  sort: number;
  version: number;
}

export async function listZones(ctx: Pick<Ctx, 'q' | 'today'>, includeInactive: boolean, id?: string): Promise<ZoneRow[]> {
  const rows = await many<Omit<ZoneRow, 'state'>>(
    ctx.q,
    `select z.id, z.code, z.name, z.kind, z.parent_id, z.map_id, z.shape, z.qr_code, z.active, z.version,
            coalesce((select jsonb_agg(zt.team_id order by zt.team_id) from gl.zone_teams zt where zt.zone_id = z.id), '[]'::jsonb) as team_ids,
            (select count(*)::int from gl.improvements i where i.zone_id = z.id and i.status <> 'done') as open_count,
            (select count(*)::int from gl.improvements i where i.zone_id = z.id and i.status <> 'done' and i.due_date < $2::date) as overdue_count,
            (select count(*)::int from gl.improvements i where i.zone_id = z.id and i.status <> 'done' and i.priority = 'high') as high_open_count,
            li.submitted_at as last_inspected_at, (li.summary ->> 'ng')::int as last_ng,
            greatest(z.updated_at, li.submitted_at, (select max(i.updated_at) from gl.improvements i where i.zone_id = z.id)) as updated_at
       from gl.zones z
       left join lateral (select s.submitted_at, s.summary from gl.inspections s
                           where s.zone_id = z.id and s.status = 'submitted' order by s.submitted_at desc limit 1) li on true
      where ($1 or z.active) and ($3::uuid is null or z.id = $3)
      order by z.code, z.id`,
    [includeInactive, ctx.today, id ?? null],
  );
  return rows.map((r) => ({ ...r, state: zoneState(r) }));
}

export const placeOps = {
  'zones.list': query(ANY, z.strictObject({ includeInactive: z.boolean().default(false) }), async (ctx, i) => listZones(ctx, i.includeInactive && can.manageWork(ctx.actor))),

  'zones.get': query(ANY, z.strictObject({ id: zId }), async (ctx, i) => {
    const zone = (await listZones(ctx, true, i.id))[0];
    if (!zone) throw notFound('zone');
    const templates = await many<{ id: string; name: string; category: string }>(
      ctx.q,
      `select t.id, t.name, t.category from gl.templates t where not t.archived and t.current_version > 0 order by t.name, t.id`,
    );
    const recommended = await many<{ templateId: string }>(ctx.q, `select distinct template_id from gl.task_defs where zone_id = $1 and active and template_id is not null`, [i.id]);
    const children = await many<{ id: string; code: string; name: string; kind: string }>(ctx.q, `select id, code, name, kind from gl.zones where parent_id = $1 and active order by code`, [i.id]);
    return { zone, templates, recommendedTemplateIds: recommended.map((r) => r.templateId), children };
  }),

  /** Resolves the public code printed in a QR label. The code is an identifier, not a credential: access still requires login and zone permission. */
  'zones.byQr': query(ANY, z.strictObject({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,16}$/) }), async (ctx, i) => {
    const zone = await must<{ id: string; code: string; name: string }>(ctx.q, 'zone', `select id, code, name from gl.zones where qr_code = $1 and active`, [i.code]);
    return zone;
  }),

  'zones.save': mutation(
    STAFF,
    z.strictObject({
      id: zId.optional(),
      version: zVersion.optional(),
      code: z.string().trim().min(1).max(24),
      name: zName(),
      kind: z.enum(['area', 'equipment']),
      parentId: zId.nullable().default(null),
      mapId: zId.nullable().default(null),
      active: z.boolean().default(true),
      teamIds: z.array(zId).max(50).optional(),
    }),
    async (ctx, i) => {
      if (i.id && i.parentId === i.id) throw forbidden('A zone cannot be its own parent');
      const values = { code: i.code, name: i.name, kind: i.kind, parent_id: i.parentId, map_id: i.mapId, active: i.active };
      const zone =
        i.id && i.version
          ? await occUpdate<ZoneRow>(ctx.q, 'zones', i.id, i.version, values, 'zone')
          : await insertRow<ZoneRow>(ctx.q, 'zones', { ...values, qr_code: randomCode(10) });
      if (i.teamIds !== undefined) {
        // Zone/team scoping is an authorisation boundary: admins only.
        if (!can.administer(ctx.actor)) throw forbidden('Only an admin can change which teams may access a zone');
        await ctx.q.query(`delete from gl.zone_teams where zone_id = $1`, [zone.id]);
        for (const teamId of new Set(i.teamIds)) await ctx.q.query(`insert into gl.zone_teams (zone_id, team_id) values ($1, $2)`, [zone.id, teamId]);
      }
      return { id: zone.id, version: zone.version };
    },
  ),

  /** Saves the geometry edited on the floor map. All-or-nothing with per-zone optimistic concurrency. */
  'zones.saveShapes': mutation(STAFF, z.strictObject({ mapId: zId, shapes: z.array(z.strictObject({ id: zId, version: zVersion, shape: shapeSchema.nullable() })).max(300) }), async (ctx, i) => {
    const out: { id: string; version: number }[] = [];
    for (const s of i.shapes) {
      const row = await occUpdate<ZoneRow>(ctx.q, 'zones', s.id, s.version, { shape: json(s.shape), map_id: s.shape ? i.mapId : null }, 'zone');
      out.push({ id: row.id, version: row.version });
    }
    return out;
  }),

  'zones.qr': query(ANY, z.strictObject({ id: zId }), async (ctx, i) => {
    const zone = await must<{ code: string; name: string; qrCode: string }>(ctx.q, 'zone', `select code, name, qr_code from gl.zones where id = $1`, [i.id]);
    const url = `${ctx.env.publicOrigin}/q/${zone.qrCode}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { ...zone, url, svg };
  }),

  'maps.list': query(ANY, none, async (ctx) => many<MapRow>(ctx.q, `select id, name, width, height, background_id, sort, version from gl.floor_maps order by sort, name, id`)),

  'maps.save': mutation(
    STAFF,
    z.strictObject({ id: zId.optional(), version: zVersion.optional(), name: zName(), width: z.number().int().min(100).max(10000), height: z.number().int().min(100).max(10000) }),
    async (ctx, i) => {
      const values = { name: i.name, width: i.width, height: i.height };
      const row = i.id && i.version ? await occUpdate<MapRow>(ctx.q, 'floor_maps', i.id, i.version, values, 'map') : await insertRow<MapRow>(ctx.q, 'floor_maps', values);
      return { id: row.id, version: row.version };
    },
  ),

  'maps.clearBackground': mutation(STAFF, z.strictObject({ id: zId, version: zVersion }), async (ctx, i) => {
    const prev = await first<{ backgroundId: string | null }>(ctx.q, `select background_id from gl.floor_maps where id = $1`, [i.id]);
    const row = await occUpdate<MapRow>(ctx.q, 'floor_maps', i.id, i.version, { background_id: null }, 'map');
    if (prev?.backgroundId) {
      const att = await first<{ storageKey: string }>(ctx.q, `delete from gl.attachments where id = $1 returning storage_key`, [prev.backgroundId]);
      if (att) await deleteBlob(ctx, att.storageKey);
    }
    return { id: row.id, version: row.version };
  }),

  'maps.delete': mutation(STAFF, z.strictObject({ id: zId }), async (ctx, i) => {
    await ctx.q.query(`update gl.zones set shape = null, version = version + 1 where map_id = $1`, [i.id]);
    await ctx.q.query(`delete from gl.floor_maps where id = $1`, [i.id]);
    return { ok: true };
  }),
};
