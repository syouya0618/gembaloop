import { z } from 'zod';
import { templateBodySchema, type TemplateBody, type TemplateItem, type TemplateSettings } from '../domain/rules';
import { badState } from '../errors';
import { ANY, STAFF, insertRow, json, many, must, mutation, occUpdate, query, zId, zName, zVersion } from './kit';

const zCategory = z.enum(['5s', 'cleaning', 'equipment', 'safety', 'quality', 'other']);

export interface TemplateRow {
  id: string;
  name: string;
  category: z.infer<typeof zCategory>;
  archived: boolean;
  currentVersion: number;
  draft: TemplateBody;
  version: number;
  updatedAt: string;
}

export interface TemplateVersionRow {
  id: string;
  templateId: string;
  version: number;
  name: string;
  items: TemplateItem[];
  settings: TemplateSettings;
  createdAt: string;
}

export const templateOps = {
  'templates.list': query(ANY, z.strictObject({ includeArchived: z.boolean().default(false) }), async (ctx, i) =>
    many<Omit<TemplateRow, 'draft'> & { itemCount: number; hasUnpublishedChanges: boolean }>(
      ctx.q,
      `select t.id, t.name, t.category, t.archived, t.current_version, t.version, t.updated_at,
              coalesce(jsonb_array_length(v.items), 0) as item_count,
              (v.id is null or v.items <> t.draft -> 'items' or v.settings <> t.draft -> 'settings' or v.name <> t.name) as has_unpublished_changes
         from gl.templates t
         left join gl.template_versions v on v.template_id = t.id and v.version = t.current_version
        where ($1 or not t.archived) order by t.archived, t.name, t.id`,
      [i.includeArchived],
    ),
  ),

  'templates.get': query(ANY, z.strictObject({ id: zId }), async (ctx, i) => {
    const template = await must<TemplateRow>(ctx.q, 'template', `select id, name, category, archived, current_version, draft, version, updated_at from gl.templates where id = $1`, [i.id]);
    const versions = await many<TemplateVersionRow>(ctx.q, `select id, template_id, version, name, items, settings, created_at from gl.template_versions where template_id = $1 order by version desc`, [i.id]);
    return { template, versions };
  }),

  /** Creates a template or saves its working draft. Running inspections are unaffected until a new version is published. */
  'templates.save': mutation(STAFF, z.strictObject({ id: zId.optional(), version: zVersion.optional(), name: zName(120), category: zCategory, body: templateBodySchema }), async (ctx, i) => {
    const values = { name: i.name, category: i.category, draft: json(i.body) };
    const row = i.id && i.version ? await occUpdate<TemplateRow>(ctx.q, 'templates', i.id, i.version, values, 'template') : await insertRow<TemplateRow>(ctx.q, 'templates', values);
    return { id: row.id, version: row.version };
  }),

  /** Freezes the draft as a new immutable version. Inspections started earlier keep the version they started with. */
  'templates.publish': mutation(STAFF, z.strictObject({ id: zId, version: zVersion }), async (ctx, i) => {
    const t = await must<TemplateRow>(ctx.q, 'template', `select id, name, draft, current_version, archived from gl.templates where id = $1`, [i.id]);
    if (t.archived) throw badState('Archived templates cannot be published');
    const body = templateBodySchema.parse(t.draft);
    if (body.items.length === 0) throw badState('Add at least one item before publishing');
    const next = t.currentVersion + 1;
    const row = await occUpdate<TemplateRow>(ctx.q, 'templates', i.id, i.version, { current_version: next }, 'template');
    await insertRow(ctx.q, 'template_versions', { template_id: i.id, version: next, name: t.name, items: json(body.items), settings: json(body.settings), created_by: ctx.actor.id });
    return { id: row.id, version: row.version, publishedVersion: next };
  }),

  'templates.duplicate': mutation(STAFF, z.strictObject({ id: zId, name: zName(120) }), async (ctx, i) => {
    const t = await must<TemplateRow>(ctx.q, 'template', `select category, draft from gl.templates where id = $1`, [i.id]);
    const row = await insertRow<TemplateRow>(ctx.q, 'templates', { name: i.name, category: t.category, draft: json(t.draft) });
    return { id: row.id, version: row.version };
  }),

  'templates.archive': mutation(STAFF, z.strictObject({ id: zId, version: zVersion, archived: z.boolean() }), async (ctx, i) => {
    const row = await occUpdate<TemplateRow>(ctx.q, 'templates', i.id, i.version, { archived: i.archived }, 'template');
    return { id: row.id, version: row.version };
  }),
};
