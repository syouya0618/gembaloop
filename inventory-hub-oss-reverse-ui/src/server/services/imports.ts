import { createHash } from "node:crypto";
import { z } from "zod";
import { CsvError, parseCsv } from "../../domain/csv.ts";
import {
  autoMapping,
  type ExistingItem,
  type ExistingState,
  type ImportKind,
  type ImportPlan,
  lineKey,
  planFingerprint,
  planImport,
} from "../../domain/import.ts";
import { AppError, conflict } from "../errors.ts";
import { audit, type Ctx, requireRole } from "./common.ts";
import { getSession } from "./sessions.ts";

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
/**
 * Request body limit for import routes. The client sends the decoded text inside JSON: Shift_JIS kanji grow from 2 to
 * 3 bytes in UTF-8, and quotes/line breaks are escaped, so a file under 2 MB can produce a larger body.
 */
export const MAX_IMPORT_BODY = MAX_IMPORT_BYTES * 2 + 64 * 1024;

// partialRecord: a mapping only lists the fields of one import kind (z.record with an enum key
// would demand every key in Zod 4).
const mappingSchema = z
  .partialRecord(
    z.enum(["sku", "name", "unit", "category", "location", "barcode", "quantity", "note"]),
    z.number().int().min(0).max(49).nullable(),
  )
  .optional();

export const importRequestInput = z.strictObject({
  kind: z.enum(["items", "lines"]),
  sessionId: z
    .uuid()
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  fileName: z
    .string()
    .max(200)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  csv: z.string().max(MAX_IMPORT_BYTES, { error: "file_too_large" }),
  mapping: mappingSchema,
  options: z.strictObject({
    duplicateMode: z.enum(["skip", "update", "add"]),
    errorMode: z.enum(["all_or_nothing", "valid_only"]),
    createMissingMasters: z.boolean(),
  }),
});
export type ImportRequest = z.infer<typeof importRequestInput>;

export const importCommitInput = importRequestInput.extend({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/) });

async function loadExisting(ctx: Ctx, kind: ImportKind, sessionId: string | null): Promise<ExistingState> {
  const items = await ctx.sql.query<{
    id: string;
    sku: string;
    sku_key: string;
    name: string;
    unit: string;
    category_name: string | null;
    location_name: string | null;
    barcode: string | null;
    note: string | null;
  }>(
    `SELECT i.id, i.sku, i.sku_key, i.name, i.unit, c.name AS category_name, lo.name AS location_name, i.barcode, i.note
       FROM items i LEFT JOIN categories c ON c.id = i.category_id LEFT JOIN locations lo ON lo.id = i.location_id`,
  );
  const names = async (table: string) =>
    new Set((await ctx.sql.query<{ n: string }>(`SELECT lower(name) AS n FROM ${table}`)).rows.map((r) => r.n));
  const lines =
    kind === "lines" && sessionId
      ? await ctx.sql.query<{ sku: string; location: string | null }>(
          "SELECT sku, location FROM count_lines WHERE session_id = $1 AND deleted_at IS NULL",
          [sessionId],
        )
      : { rows: [] };
  return {
    items: new Map<string, ExistingItem>(
      items.rows.map((i) => [
        i.sku_key,
        {
          id: i.id,
          sku: i.sku,
          name: i.name,
          unit: i.unit,
          categoryName: i.category_name,
          locationName: i.location_name,
          barcode: i.barcode,
          note: i.note,
        },
      ]),
    ),
    categories: await names("categories"),
    locations: await names("locations"),
    units: await names("units"),
    sessionLineKeys: new Set(lines.rows.map((l) => lineKey(l.sku, l.location))),
  };
}

async function plan(ctx: Ctx, input: ImportRequest): Promise<ImportPlan> {
  requireRole(ctx, "admin");
  if (input.kind === "lines") {
    if (!input.sessionId) throw new AppError(422, "validation", "validation", { sessionId: "required" });
    const session = await getSession(ctx, input.sessionId);
    if (session.status !== "active") throw new AppError(409, "session_not_editable");
  }
  let parsed: ReturnType<typeof parseCsv>;
  try {
    parsed = parseCsv(input.csv);
  } catch (error) {
    if (error instanceof CsvError) {
      throw new AppError(422, `csv_${error.code}`, error.code, { line: error.line ?? null });
    }
    throw error;
  }

  const mapping = input.mapping ?? autoMapping(input.kind, parsed.header);
  const existing = await loadExisting(ctx, input.kind, input.sessionId);
  const result = planImport(input.kind, parsed, mapping, input.options, existing);
  return result;
}

export function fingerprintOf(result: ImportPlan): string {
  return createHash("sha256").update(planFingerprint(result)).digest("hex");
}

export async function previewImport(ctx: Ctx, input: ImportRequest) {
  // plan() checks the role first, so non-admins never get the CSV parsed.
  const result = await plan(ctx, input);
  const parsed = parseCsvSafe(input.csv);

  return {
    header: parsed?.header ?? [],
    mapping: input.mapping ?? (parsed ? autoMapping(input.kind, parsed.header) : {}),
    plan: {
      ...result,
      // Keep the response small: every error row, plus the first 200 other rows.
      rows: [...result.rows.filter((r) => r.action === "error"), ...result.rows.filter((r) => r.action !== "error").slice(0, 200)].sort(
        (a, b) => a.line - b.line,
      ),
    },
    totalRows: result.rows.length,
    fingerprint: fingerprintOf(result),
  };
}

function parseCsvSafe(text: string) {
  try {
    return parseCsv(text);
  } catch {
    return null;
  }
}

const AUDIT_SAMPLE = 20;

/** Count and the first names per master kind — enough to trace an import without exceeding the audit size limit. */
export function summariseNames(names: Record<string, string[]>): Record<string, { count: number; sample: string[] }> {
  const out: Record<string, { count: number; sample: string[] }> = {};
  for (const [kind, list] of Object.entries(names)) out[kind] = { count: list.length, sample: list.slice(0, AUDIT_SAMPLE) };
  return out;
}

/**
 * Applies an import. The plan is recomputed inside this transaction; if it differs from the
 * previewed one (someone changed data in the meantime) nothing is written.
 */
export async function commitImport(ctx: Ctx, input: ImportRequest & { fingerprint: string }) {
  const result = await plan(ctx, input);
  if (fingerprintOf(result) !== input.fingerprint) throw conflict("preview_stale");
  if (!result.canCommit) throw new AppError(422, "import_has_errors", "import_has_errors", { counts: result.counts });

  const masterIds = { categories: new Map<string, string>(), locations: new Map<string, string>() };
  const ensureMaster = async (table: "categories" | "locations" | "units", name: string) => {
    const r = await ctx.sql.query<{ id: string }>(
      `INSERT INTO ${table} (name, sort_order) VALUES ($1, coalesce((SELECT max(sort_order) FROM ${table}), 0) + 10)
       ON CONFLICT DO NOTHING RETURNING id`,
      [name],
    );
    return r.rows[0]?.id;
  };
  for (const name of result.newMasters.categories) await ensureMaster("categories", name);
  for (const name of result.newMasters.locations) await ensureMaster("locations", name);
  for (const name of result.newMasters.units) await ensureMaster("units", name);
  const idOf = async (table: "categories" | "locations", name: string | null) => {
    if (!name) return null;
    const cache = masterIds[table];
    const key = name.toLowerCase();
    if (!cache.has(key)) {
      const r = await ctx.sql.query<{ id: string }>(`SELECT id FROM ${table} WHERE lower(name) = $1`, [key]);
      cache.set(key, r.rows[0]?.id ?? "");
    }
    return cache.get(key) || null;
  };

  let inserted = 0;
  let updated = 0;
  for (const row of result.rows) {
    const v = row.values;
    if (input.kind === "items") {
      if (row.action === "insert") {
        await ctx.sql.query(
          `INSERT INTO items (sku, sku_key, name, unit, category_id, location_id, barcode, note, sort_order)
           VALUES ($1, '', $2, $3, $4, $5, $6, $7, coalesce((SELECT max(sort_order) FROM items), 0) + 10)`,
          [v.sku, v.name, v.unit, await idOf("categories", v.category), await idOf("locations", v.location), v.barcode, v.note],
        );
        inserted += 1;
      } else if (row.action === "update" && row.itemId) {
        await ctx.sql.query(
          `UPDATE items SET name = $2, unit = coalesce($3, unit),
                  category_id = CASE WHEN $4::text IS NULL THEN category_id ELSE $5::uuid END,
                  location_id = CASE WHEN $6::text IS NULL THEN location_id ELSE $7::uuid END,
                  barcode = coalesce($8, barcode), note = coalesce($9, note)
            WHERE id = $1`,
          [
            row.itemId,
            v.name,
            v.unit,
            v.category,
            await idOf("categories", v.category),
            v.location,
            await idOf("locations", v.location),
            v.barcode,
            v.note,
          ],
        );
        updated += 1;
      }
    } else if (row.action === "insert") {
      await ctx.sql.query(
        `INSERT INTO count_lines (session_id, item_id, sku, name, category, location, unit, quantity, note, origin, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'import', ih_current_user_id())`,
        [input.sessionId, row.itemId, v.sku, v.name, v.category, v.location, v.unit, v.quantity, v.note],
      );
      inserted += 1;
    }
  }
  const skipped = result.rows.length - inserted - updated;
  const job = await ctx.sql.query<{ id: string }>(
    `INSERT INTO import_jobs (kind, session_id, file_name, total_rows, inserted_rows, updated_rows, skipped_rows, options, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, ih_current_user_id()) RETURNING id`,
    [input.kind, input.sessionId, input.fileName, result.rows.length, inserted, updated, skipped, JSON.stringify(input.options)],
  );
  const jobId = job.rows[0]?.id as string;
  await audit(
    ctx,
    "import.commit",
    { type: "import", id: jobId, sessionId: input.sessionId },
    {
      kind: input.kind,
      file_name: input.fileName,
      inserted,
      updated,
      skipped,
      errors: result.counts.error,
      // Bounded: the audit row has a 16 KB limit and an import may create hundreds of masters.
      new_masters: summariseNames(result.newMasters),
      options: input.options,
    },
  );
  return { jobId, inserted, updated, skipped, errors: result.counts.error, newMasters: result.newMasters };
}
