import { z } from 'zod';
import type { SecretBox } from '../crypto';
import { j, type Queryable } from '../db';
import type { Day } from '../domain/dates';
import { isDay, todayIn } from '../domain/dates';
import type { Actor, Role } from '../domain/rules';
import { AppError, conflict, notFound } from '../errors';

// ------------------------------------------------------------------ environment ports
export interface BlobStore {
  /** True when the store lives in the same database transaction (a rollback also undoes blob changes). */
  readonly transactional: boolean;
  put(q: Queryable, key: string, bytes: Uint8Array): Promise<void>;
  get(q: Queryable, key: string): Promise<Uint8Array | null>;
  delete(q: Queryable, key: string): Promise<void>;
}

export interface NormalizedImage {
  bytes: Uint8Array;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number | null;
  height: number | null;
}

export interface ImageProcessor {
  /** Verifies the real type, re-encodes (dropping EXIF / GPS metadata) and bounds the size. Throws VALIDATION on bad input. */
  normalize(bytes: Uint8Array, declaredMime: string): Promise<NormalizedImage>;
}

export interface RemoteResponse {
  status: number;
  json: unknown;
  retryAfterSeconds?: number;
}

export interface RemoteFetcher {
  /** Server-to-server GET with Bearer auth. Implementations enforce origin allow-list, SSRF rules, timeout and size limits. */
  getJson(origin: string, path: string, token: string): Promise<RemoteResponse>;
}

export interface Env {
  mode: 'server' | 'demo';
  blobs: BlobStore;
  images: ImageProcessor;
  fetcher: RemoteFetcher;
  secrets: SecretBox;
  /** Origins an admin is allowed to connect to (server configuration, not user input). */
  allowedOrigins: string[];
  /** Public origin of this installation, used for QR codes and links. */
  publicOrigin: string;
}

export interface OrgRow {
  name: string;
  instanceId: string;
  timezone: string;
  defaultLocale: 'ja' | 'en';
  signupEnabled: boolean;
  reviewerSeparation: boolean;
  closedWeekdays: number[];
  kioskShowNames: boolean;
  setupCompletedAt: string | null;
  version: number;
}

export interface Ctx {
  q: Queryable;
  actor: Actor;
  env: Env;
  org: OrgRow;
  now: Date;
  today: Day;
  requestId: string;
  /** Side effects that cannot be rolled back (deleting a file) run only after the transaction committed. */
  afterCommit: (() => Promise<void>)[];
}

/**
 * Deletes a stored photo. A file store is not transactional, so the file is removed only after the
 * surrounding transaction committed: a later failure must never leave a record pointing at a missing file.
 */
export async function deleteBlob(ctx: Pick<Ctx, 'q' | 'env' | 'afterCommit'>, key: string): Promise<void> {
  if (ctx.env.blobs.transactional) await ctx.env.blobs.delete(ctx.q, key);
  else ctx.afterCommit.push(() => ctx.env.blobs.delete(ctx.q, key));
}

// ------------------------------------------------------------------ op definition
export interface OpDef<S extends z.ZodType = z.ZodType, O = unknown> {
  input: S;
  roles: readonly Role[];
  /** Mutations are audited and require CSRF protection over HTTP. */
  mutation: boolean;
  handler: (ctx: Ctx, input: z.output<S>) => Promise<O>;
}

export const ANY: readonly Role[] = ['admin', 'leader', 'worker', 'viewer'];
export const WRITERS: readonly Role[] = ['admin', 'leader', 'worker'];
export const STAFF: readonly Role[] = ['admin', 'leader'];
export const ADMIN: readonly Role[] = ['admin'];

export const query = <S extends z.ZodType, O>(roles: readonly Role[], input: S, handler: OpDef<S, O>['handler']): OpDef<S, O> => ({
  input,
  roles,
  mutation: false,
  handler,
});

export const mutation = <S extends z.ZodType, O>(roles: readonly Role[], input: S, handler: OpDef<S, O>['handler']): OpDef<S, O> => ({
  input,
  roles,
  mutation: true,
  handler,
});

// ------------------------------------------------------------------ shared zod atoms
export const zId = z.uuid();
export const zVersion = z.number().int().min(1);
export const zDay = z.string().refine(isDay, 'Expected YYYY-MM-DD');
export const zText = (max: number) => z.string().trim().max(max);
export const zName = (max = 80) => z.string().trim().min(1).max(max);
export const zRequestId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export const zPage = z.strictObject({ page: z.number().int().min(1).default(1), pageSize: z.number().int().min(1).max(100).default(25) });
export const none = z.strictObject({});

export interface Page<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

// ------------------------------------------------------------------ query helpers
const camel = (k: string): string => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function camelRow<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(row)) out[camel(k)] = row[k];
  return out as T;
}

/** Runs a query and converts column names to camelCase (top level only; JSON payloads are untouched). */
export async function many<T>(q: Queryable, sql: string, params?: unknown[]): Promise<T[]> {
  return (await q.query<Record<string, unknown>>(sql, params)).map((r) => camelRow<T>(r));
}

export async function first<T>(q: Queryable, sql: string, params?: unknown[]): Promise<T | undefined> {
  return (await many<T>(q, sql, params))[0];
}

export async function must<T>(q: Queryable, what: string, sql: string, params?: unknown[]): Promise<T> {
  const row = await first<T>(q, sql, params);
  if (!row) throw notFound(what);
  return row;
}

export async function count(q: Queryable, sql: string, params?: unknown[]): Promise<number> {
  const row = (await q.query<{ n: number | string }>(sql, params))[0];
  return Number(row?.n ?? 0);
}

class JsonParam {
  constructor(readonly text: string) {}
}
/** Marks a value as JSON for `insertRow` / `occUpdate`. */
export const json = (v: unknown): JsonParam => new JsonParam(j(v));

type Values = Record<string, unknown>;

function bind(values: Values, offset = 0): { cols: string[]; holders: string[]; params: unknown[] } {
  const cols: string[] = [];
  const holders: string[] = [];
  const params: unknown[] = [];
  for (const [col, v] of Object.entries(values)) {
    if (v === undefined) continue;
    if (!/^[a-z_][a-z0-9_]*$/.test(col)) throw new Error(`Unsafe column name: ${col}`);
    cols.push(col);
    params.push(v instanceof JsonParam ? v.text : v);
    holders.push(v instanceof JsonParam ? `$${params.length + offset}::text::jsonb` : `$${params.length + offset}`);
  }
  return { cols, holders, params };
}

export async function insertRow<T>(q: Queryable, table: string, values: Values): Promise<T> {
  const { cols, holders, params } = bind(values);
  const row = await first<T>(q, `insert into gl.${table} (${cols.join(', ')}) values (${holders.join(', ')}) returning *`, params);
  if (!row) throw new AppError('FORBIDDEN', 'Not allowed by data policy');
  return row;
}

/**
 * Optimistic-concurrency update: succeeds only if the row still has `version`.
 * A stale version yields CONFLICT (with the current version) so the client can show a merge / reload choice.
 */
export async function occUpdate<T>(q: Queryable, table: string, id: string, version: number, values: Values, what: string): Promise<T> {
  const { cols, holders, params } = bind(values, 2);
  const sets = cols.map((c, i) => `${c} = ${holders[i]}`);
  sets.push('version = version + 1');
  const row = await first<T>(q, `update gl.${table} set ${sets.join(', ')} where id = $1 and version = $2 returning *`, [id, version, ...params]);
  if (row) return row;
  const cur = await first<{ version: number }>(q, `select version from gl.${table} where id = $1`, [id]);
  if (!cur) throw notFound(what);
  throw conflict(what, cur.version);
}

// ------------------------------------------------------------------ cross-cutting writes
export async function audit(ctx: Pick<Ctx, 'q' | 'actor' | 'requestId'>, action: string, targetType: string | null, targetId: string | null, detail: Record<string, unknown> = {}): Promise<void> {
  await ctx.q.query(
    `insert into gl.audit_log (actor_id, actor_role, action, target_type, target_id, detail, request_id) values ($1, $2, $3, $4, $5, $6::text::jsonb, $7)`,
    [ctx.actor.id, ctx.actor.role, action, targetType, targetId, j(detail), ctx.requestId],
  );
}

/** In-app notification. Never notifies the actor about their own action; `dedupeKey` makes repeated triggers idempotent. */
export async function notify(ctx: Pick<Ctx, 'q' | 'actor'>, userId: string | null | undefined, kind: string, payload: Record<string, unknown>, link: string | null, dedupeKey?: string): Promise<void> {
  if (!userId || userId === ctx.actor.id) return;
  await ctx.q.query(`select gl.notify($1::uuid, $2::text, $3::text::jsonb, $4::text, $5::text)`, [userId, kind, j(payload), link, dedupeKey ?? null]);
}

export async function loadOrg(q: Queryable): Promise<OrgRow> {
  return must<OrgRow>(
    q,
    'organisation',
    `select name, instance_id, timezone, default_locale, signup_enabled, reviewer_separation, closed_weekdays, kiosk_show_names, setup_completed_at, version from gl.org`,
  );
}

export function makeCtx(q: Queryable, actor: Actor, env: Env, org: OrgRow, requestId: string, now: Date = new Date()): Ctx {
  return { q, actor, env, org, now, today: todayIn(org.timezone, now), requestId, afterCommit: [] };
}

/** Escapes LIKE wildcards in user search text. */
export const like = (s: string): string => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
