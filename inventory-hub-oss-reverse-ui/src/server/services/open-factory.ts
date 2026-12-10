import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { EXPORT_FORMAT, type ExportSnapshot } from "../../domain/export.ts";
import type { Database, Sql } from "../db/types.ts";
import { AppError } from "../errors.ts";
import { audit, type Ctx, requireRole } from "./common.ts";
import { verifyLocationEvidence, verifySnapshotDigest } from "./export-integrity.ts";

export type Resource = "capabilities" | "locations" | "items" | "snapshots" | "lines";
interface Page {
  page: number;
  pageSize: number;
}
const SCOPE = "inventory:read";
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const BEARER = /^ihr_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/;
interface Stored {
  id: string;
  session_id: string;
  snapshot: ExportSnapshot;
  snapshot_sha256: string;
  ofl_location_evidence?: unknown;
}

export async function issueCredential(ctx: Ctx, label: string, days: number) {
  requireRole(ctx, "admin");
  const id = randomUUID();
  const bearer = `ihr_${id}.${randomBytes(32).toString("base64url")}`;
  await ctx.sql.query(
    "INSERT INTO ofl_credentials(id,label,scope,secret_hash,created_by,expires_at) VALUES ($1,$2,$3,$4,ih_current_user_id(),now()+$5::int*interval '1 day')",
    [id, label, SCOPE, createHash("sha256").update(bearer).digest(), days],
  );
  await audit(ctx, "ofl.issue", { type: "ofl_credential", id }, { scope: SCOPE });
  return { id, token: bearer, scope: SCOPE };
}

export async function revokeCredential(ctx: Ctx, id: string) {
  requireRole(ctx, "admin");
  const result = await ctx.sql.query("UPDATE ofl_credentials SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL", [id]);
  if (result.rowCount !== 1) throw new AppError(404, "not_found");
  await audit(ctx, "ofl.revoke", { type: "ofl_credential", id }, {});
  return { ok: true };
}

function verified(row: Stored) {
  const snap = row.snapshot;
  verifySnapshotDigest(snap, row.snapshot_sha256);
  if (snap.format !== EXPORT_FORMAT || snap.schemaVersion !== 1 || snap.kind !== "final" || snap.session.id !== row.session_id) {
    throw new AppError(500, "export_integrity");
  }
  return snap;
}

const columns = {
  locations: "SELECT id,name,is_active AS active FROM ih.locations",
  items: 'SELECT id,sku,name,unit,location_id AS "locationId",is_active AS active FROM ih.items',
  snapshots: "SELECT id,session_id,snapshot,snapshot_sha256 FROM ih.export_records",
} as const;

async function listing(sql: Sql, resource: keyof typeof columns, page: Page) {
  const ordering = resource === "snapshots" ? "(snapshot->>'exportedAt')::timestamptz DESC, id" : "id";
  const from = columns[resource];
  // Count and page use one SQL snapshot, including empty out-of-range pages.
  // Only constant query fragments from this module enter the statement.
  const result = await sql.query<{ total: number; data: Record<string, unknown>[] }>(
    `SELECT (SELECT count(*)::int FROM (${from}) all_rows) AS total,
        coalesce((SELECT json_agg(p ORDER BY ${ordering}) FROM
           (${from} ORDER BY ${ordering} LIMIT $1 OFFSET $2) p),'[]'::json) AS data`,
    [page.pageSize, (page.page - 1) * page.pageSize],
  );
  const { total, data } = result.rows[0]!;
  if (resource !== "snapshots") return { ...page, total, data };
  return {
    ...page,
    total,
    data: data.map((raw) => {
      const row = raw as unknown as Stored;
      const snap = verified(row);
      return {
        id: row.id,
        sessionId: row.session_id,
        name: snap.session.name,
        exportedAt: snap.exportedAt,
        closedAt: snap.session.closedAt,
      };
    }),
  };
}

async function lines(sql: Sql, id: string, page: Page) {
  if (!UUID.test(id)) throw new AppError(404, "not_found");
  const result = await sql.query<Stored>("SELECT id,session_id,snapshot,snapshot_sha256,ofl_location_evidence FROM ih.export_records WHERE id=$1", [id]);
  const row = result.rows[0];
  if (!row) throw new AppError(404, "not_found");
  const snap = verified(row);
  const locations = verifyLocationEvidence(row.ofl_location_evidence, row.snapshot_sha256, snap.lines.length);
  const offset = (page.page - 1) * page.pageSize;
  return {
    ...page,
    total: snap.lines.length,
    data: snap.lines.slice(offset, offset + page.pageSize).map((line, i) => ({
      id: `${row.id}:${offset + i + 1}`,
      sku: line.sku,
      name: line.name,
      locationLabel: line.location,
      quantity: line.quantity,
      unit: line.unit,
      itemId: null,
      locationId: locations?.[offset + i] ?? null,
    })),
  };
}

const positive = z
  .string()
  .regex(/^[1-9]\d{0,8}$/)
  .transform(Number);
const pagination = z.strictObject({ page: positive.optional(), pageSize: positive.pipe(z.number().max(100)).optional() });

function parsePage(resource: Resource, query: URLSearchParams): Page {
  const fields = Object.fromEntries(query);
  const parsed = pagination.safeParse(fields);
  if (query.size !== Object.keys(fields).length || !parsed.success || (resource === "capabilities" && query.size !== 0)) {
    throw new AppError(400, "bad_request");
  }
  return { page: parsed.data.page ?? 1, pageSize: parsed.data.pageSize ?? 50 };
}

export async function providerRead(db: Database, token: string, resource: Resource, query: URLSearchParams, id?: string) {
  if (!BEARER.test(token)) throw new AppError(401, "unauthorized");
  return db.transaction(async (sql) => {
    await sql.exec("SET LOCAL ROLE ih_ofl_reader");
    await sql.query("SELECT set_config('ih.ofl_bearer',$1,true)", [token]);
    const auth = await sql.query<{ scope: string | null }>("SELECT ih.ofl_scope() AS scope");
    if (!auth.rows[0]?.scope) throw new AppError(401, "unauthorized");
    if (auth.rows[0].scope !== SCOPE) throw new AppError(403, "forbidden");
    const page = parsePage(resource, query);
    const used = await sql.query<{ ok: boolean }>("SELECT ih.ofl_record_use() AS ok");
    if (!used.rows[0]?.ok) throw new AppError(401, "unauthorized");
    if (resource === "capabilities") {
      const result = await sql.query<{ id: string }>("SELECT ofl_instance_id AS id FROM ih.workspace");
      return { data: { product: "inventory-hub", contractVersion: 1, instanceId: result.rows[0]!.id, scopes: [SCOPE] } };
    }
    if (resource === "lines") return lines(sql, id ?? "", page);
    return listing(sql, resource, page);
  });
}
