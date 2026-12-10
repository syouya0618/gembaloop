/**
 * Minimal database port shared by every runtime:
 *  - server: node-postgres pool connected as the restricted `gl_app` role
 *  - tests:  PGlite (in-process) or a real PostgreSQL
 *  - /demo:  PGlite in the browser (IndexedDB persistence)
 * Business code only ever sees `Queryable` inside a transaction whose RLS context is set.
 */
export type Row = Record<string, unknown>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface OwnerQueryable extends Queryable {
  /** Executes a multi-statement SQL script (simple protocol). */
  exec(sql: string): Promise<void>;
}

export type CtxRole = 'system' | 'admin' | 'leader' | 'worker' | 'viewer' | 'kiosk' | 'integration';

export interface DbContext {
  userId: string | null;
  role: CtxRole;
}

export interface Db {
  /** Runs `fn` in one transaction as the restricted role with the RLS context applied. */
  tx<T>(ctx: DbContext, fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** Runs `fn` in one transaction as the schema owner (migrations, restore). Never used for user requests. */
  owner<T>(fn: (q: OwnerQueryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export async function applyContext(q: Queryable, ctx: DbContext): Promise<void> {
  await q.query(`select set_config('gl.user_id', $1, true), set_config('gl.role', $2, true)`, [ctx.userId ?? '', ctx.role]);
}

export const SYSTEM: DbContext = { userId: null, role: 'system' };

/** Normalises the text form of timestamptz ("2026-12-06 22:28:08.361+00") to ISO-8601 UTC. */
export function pgTimestampToIso(v: string): string {
  let s = v.replace(' ', 'T');
  if (/[+-]\d{2}$/.test(s)) s += ':00';
  else if (!/(Z|[+-]\d{2}:\d{2})$/.test(s)) s += 'Z';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
}

export const PG_OID = { DATE: 1082, TIMESTAMPTZ: 1184, TIMESTAMP: 1114, NUMERIC: 1700, INT8: 20 } as const;

export async function one<T = Row>(q: Queryable, sql: string, params?: unknown[]): Promise<T | undefined> {
  const rows = await q.query<T>(sql, params);
  return rows[0];
}

/** JSON parameter helper: always bind as text and cast in SQL (`$n::text::jsonb`) so both drivers agree. */
export const j = (v: unknown): string => JSON.stringify(v ?? null);
