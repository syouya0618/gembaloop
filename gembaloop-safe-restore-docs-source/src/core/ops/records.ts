import { z } from 'zod';
import { uuid } from '../crypto';
import { can } from '../domain/rules';
import { badState, forbidden, invalid, notFound } from '../errors';
import { assertMayEdit, getImprovement, logImprovementEvent } from './improvements';
import { ANY, STAFF, WRITERS, count, deleteBlob, first, insertRow, json, many, must, mutation, occUpdate, query, zDay, zId, zName, zPage, zText, zVersion, type Ctx, type Page } from './kit';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_PER_OWNER = 20;

export const OWNER_TYPES = ['inspection', 'improvement', 'map'] as const;
export const PHOTO_KINDS = ['evidence', 'before', 'after', 'background'] as const;

export interface AttachmentRow {
  id: string;
  ownerType: (typeof OWNER_TYPES)[number];
  ownerId: string;
  itemKey: string | null;
  kind: (typeof PHOTO_KINDS)[number];
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  createdBy: string | null;
  createdAt: string;
}

const ATT_COLS = `id, owner_type, owner_id, item_key, kind, mime, size, width, height, created_by, created_at`;

export interface NewAttachment {
  ownerType: (typeof OWNER_TYPES)[number];
  ownerId: string;
  itemKey?: string | null;
  kind: (typeof PHOTO_KINDS)[number];
  bytes: Uint8Array;
  mime: string;
}

/**
 * Stores a photo: permission check on the owning record, real type verification,
 * re-encoding (EXIF / GPS removed), size bound, private storage. Bytes never go through a public URL.
 */
export async function addAttachment(ctx: Ctx, n: NewAttachment): Promise<AttachmentRow> {
  if (!can.record(ctx.actor)) throw forbidden();
  if (n.bytes.byteLength === 0) throw invalid('Empty file');
  if (n.bytes.byteLength > MAX_UPLOAD_BYTES) throw invalid('File is too large (max 10 MB)');
  let zoneId: string | null = null;
  if (n.ownerType === 'inspection') {
    const s = await must<{ startedBy: string | null; status: string; zoneId: string | null }>(ctx.q, 'inspection', `select started_by, status, zone_id from gl.inspections where id = $1`, [n.ownerId]);
    if (!can.manageWork(ctx.actor) && (s.startedBy !== ctx.actor.id || s.status !== 'draft')) throw forbidden('Only the person recording this checklist can add photos');
    if (n.kind !== 'evidence') throw invalid('Checklist photos are evidence photos');
    zoneId = s.zoneId;
  } else if (n.ownerType === 'improvement') {
    const imp = await getImprovement(ctx, n.ownerId);
    assertMayEdit(ctx, imp);
    if (n.kind === 'background') throw invalid('Unsupported photo kind');
    zoneId = imp.zoneId;
  } else {
    if (!can.manageWork(ctx.actor)) throw forbidden();
    if (n.kind !== 'background') throw invalid('A map only takes a background image');
    await must(ctx.q, 'map', `select id from gl.floor_maps where id = $1`, [n.ownerId]);
  }
  const existing = await count(ctx.q, `select count(*)::int as n from gl.attachments where owner_type = $1 and owner_id = $2`, [n.ownerType, n.ownerId]);
  if (n.ownerType !== 'map' && existing >= MAX_PER_OWNER) throw badState(`At most ${MAX_PER_OWNER} photos per record`);

  const img = await ctx.env.images.normalize(n.bytes, n.mime);
  const key = `${n.ownerType}/${uuid()}`;
  await ctx.env.blobs.put(ctx.q, key, img.bytes);
  const row = await insertRow<AttachmentRow>(ctx.q, 'attachments', {
    owner_type: n.ownerType,
    owner_id: n.ownerId,
    item_key: n.itemKey ?? null,
    kind: n.kind,
    mime: img.mime,
    size: img.bytes.byteLength,
    width: img.width,
    height: img.height,
    storage_key: key,
    zone_id: zoneId,
    created_by: ctx.actor.id,
  });
  if (n.ownerType === 'map') {
    const prev = await first<{ backgroundId: string | null }>(ctx.q, `select background_id from gl.floor_maps where id = $1`, [n.ownerId]);
    await ctx.q.query(`update gl.floor_maps set background_id = $2, version = version + 1 where id = $1`, [n.ownerId, row.id]);
    if (prev?.backgroundId) await removeAttachment(ctx, prev.backgroundId);
  }
  if (n.ownerType === 'improvement') await logImprovementEvent(ctx, n.ownerId, 'attach', { kind: n.kind, attachmentId: row.id });
  return row;
}

async function removeAttachment(ctx: Ctx, id: string): Promise<void> {
  const row = await first<{ storageKey: string }>(ctx.q, `delete from gl.attachments where id = $1 returning storage_key`, [id]);
  if (row) await deleteBlob(ctx, row.storageKey);
}

/** Reads photo bytes. Row-level security has already decided whether the caller may see the owning zone. */
export async function readAttachment(ctx: Pick<Ctx, 'q' | 'env'>, id: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const row = await must<{ storageKey: string; mime: string }>(ctx.q, 'photo', `select storage_key, mime from gl.attachments where id = $1`, [id]);
  const bytes = await ctx.env.blobs.get(ctx.q, row.storageKey);
  if (!bytes) throw notFound('photo file');
  return { bytes, mime: row.mime };
}

const reviewBody = z.strictObject({ goals: zText(4000).default(''), wentWell: zText(4000).default(''), problems: zText(4000).default(''), nextActions: zText(4000).default('') });

export interface ReviewRow {
  id: string;
  kind: 'plan' | 'retro';
  title: string;
  periodStart: string | null;
  periodEnd: string | null;
  zoneId: string | null;
  zoneCode: string | null;
  body: z.infer<typeof reviewBody>;
  createdByName: string | null;
  version: number;
  updatedAt: string;
}

export const recordOps = {
  'attachments.list': query(ANY, z.strictObject({ ownerType: z.enum(OWNER_TYPES), ownerId: zId }), async (ctx, i) =>
    many<AttachmentRow>(ctx.q, `select ${ATT_COLS} from gl.attachments where owner_type = $1 and owner_id = $2 order by created_at, id`, [i.ownerType, i.ownerId]),
  ),

  'attachments.delete': mutation(WRITERS, z.strictObject({ id: zId }), async (ctx, i) => {
    const att = await must<AttachmentRow>(ctx.q, 'photo', `select ${ATT_COLS} from gl.attachments where id = $1`, [i.id]);
    if (!can.manageWork(ctx.actor)) {
      if (att.createdBy !== ctx.actor.id) throw forbidden('Only the uploader or a leader can delete a photo');
      if (att.ownerType === 'inspection') {
        const s = await first<{ status: string }>(ctx.q, `select status from gl.inspections where id = $1`, [att.ownerId]);
        if (s?.status === 'submitted') throw forbidden('Photos of a submitted checklist are records; ask a leader');
      }
    }
    if (att.ownerType === 'map') await ctx.q.query(`update gl.floor_maps set background_id = null, version = version + 1 where background_id = $1`, [i.id]);
    await removeAttachment(ctx, i.id);
    if (att.ownerType === 'improvement') await logImprovementEvent(ctx, att.ownerId, 'attach', { kind: att.kind, attachmentId: att.id, removed: true });
    return { ok: true };
  }),

  /** Before / after comparison list: improvements that have photos, newest first. */
  'photos.byImprovement': query(ANY, zPage.extend({ zoneId: zId.optional(), from: zDay.optional(), to: zDay.optional(), pairedOnly: z.boolean().default(false) }), async (ctx, i) => {
    const params = [i.zoneId ?? null, i.from ?? null, i.to ?? null, i.pairedOnly];
    const base = `
      from gl.improvements i
      left join gl.zones z on z.id = i.zone_id
      join lateral (
        select coalesce(jsonb_agg(a.id order by a.created_at) filter (where a.kind = 'before'), '[]'::jsonb) as before,
               coalesce(jsonb_agg(a.id order by a.created_at) filter (where a.kind = 'after'), '[]'::jsonb) as after,
               coalesce(jsonb_agg(a.id order by a.created_at) filter (where a.kind = 'evidence'), '[]'::jsonb) as evidence,
               count(*)::int as n, max(a.created_at) as last_at
          from gl.attachments a where a.owner_type = 'improvement' and a.owner_id = i.id) p on p.n > 0
      where ($1::uuid is null or i.zone_id = $1) and ($2::date is null or p.last_at::date >= $2) and ($3::date is null or p.last_at::date <= $3)
        and (not $4 or (jsonb_array_length(p.before) > 0 and jsonb_array_length(p.after) > 0))`;
    const total = await count(ctx.q, `select count(*)::int as n ${base}`, params);
    const data = await many<{ id: string; seq: number; title: string; status: string; zoneCode: string | null; before: string[]; after: string[]; evidence: string[]; lastAt: string }>(
      ctx.q,
      `select i.id, i.seq, i.title, i.status, z.code as zone_code, p.before, p.after, p.evidence, p.last_at ${base} order by p.last_at desc, i.id limit $5 offset $6`,
      [...params, i.pageSize, (i.page - 1) * i.pageSize],
    );
    return { data, page: i.page, pageSize: i.pageSize, total } satisfies Page<unknown>;
  }),

  'reviews.list': query(ANY, z.strictObject({ kind: z.enum(['plan', 'retro']).optional() }), async (ctx, i) =>
    many<ReviewRow>(
      ctx.q,
      `select r.id, r.kind, r.title, r.period_start, r.period_end, r.zone_id, z.code as zone_code, r.body, u.name as created_by_name, r.version, r.updated_at
         from gl.reviews r left join gl.zones z on z.id = r.zone_id left join gl.users u on u.id = r.created_by
        where ($1::text is null or r.kind = $1) order by coalesce(r.period_end, r.updated_at::date) desc, r.id limit 200`,
      [i.kind ?? null],
    ),
  ),

  'reviews.save': mutation(
    STAFF,
    z.strictObject({ id: zId.optional(), version: zVersion.optional(), kind: z.enum(['plan', 'retro']), title: zName(160), periodStart: zDay.nullable().default(null), periodEnd: zDay.nullable().default(null), zoneId: zId.nullable().default(null), body: reviewBody }),
    async (ctx, i) => {
      if (i.periodStart && i.periodEnd && i.periodEnd < i.periodStart) throw invalid('Period end must not be before its start');
      const values = { kind: i.kind, title: i.title, period_start: i.periodStart, period_end: i.periodEnd, zone_id: i.zoneId, body: json(i.body) };
      const row = i.id && i.version ? await occUpdate<ReviewRow>(ctx.q, 'reviews', i.id, i.version, values, 'review') : await insertRow<ReviewRow>(ctx.q, 'reviews', { ...values, created_by: ctx.actor.id });
      return { id: row.id, version: row.version };
    },
  ),

  'reviews.delete': mutation(STAFF, z.strictObject({ id: zId }), async (ctx, i) => {
    await ctx.q.query(`delete from gl.reviews where id = $1`, [i.id]);
    return { ok: true };
  }),
};
