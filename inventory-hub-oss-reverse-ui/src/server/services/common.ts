import type { Me, Role } from "../../domain/types.ts";
import type { Sql } from "../db/types.ts";
import { AppError, forbidden, unauthenticated } from "../errors.ts";

/** Everything a service needs for one request. `sql` already runs as ih_app for `me`. */
export interface Ctx {
  sql: Sql;
  me: Me | null;
  requestId: string;
}

export interface AuthedCtx extends Ctx {
  me: Me;
}

export function requireUser(ctx: Ctx): asserts ctx is AuthedCtx {
  if (!ctx.me) throw unauthenticated();
}

export function requireRole(ctx: Ctx, ...roles: Role[]): asserts ctx is AuthedCtx {
  requireUser(ctx);
  if (!roles.includes((ctx as AuthedCtx).me.role)) {
    throw new AppError(403, "forbidden", "forbidden", { reason: "role", required: roles });
  }
}

export function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}

export function isoRequired(value: unknown): string {
  return iso(value) ?? new Date(0).toISOString();
}

/** Appends an audit event (actor is stamped by the database from the session token). */
export async function audit(
  ctx: Ctx,
  action: string,
  target: { type?: string; id?: string | null; sessionId?: string | null },
  details: Record<string, unknown> = {},
  anonymousLabel?: string,
): Promise<void> {
  await ctx.sql.query("SELECT ih_audit($1, $2, $3, $4::uuid, $5::jsonb, $6)", [
    action,
    target.type ?? null,
    target.id ?? null,
    target.sessionId ?? null,
    JSON.stringify(details),
    anonymousLabel ?? null,
  ]);
}

/** Escapes LIKE wildcards in user search input. */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function loadMe(sql: Sql): Promise<Me | null> {
  const r = await sql.query<{
    id: string;
    login_id: string;
    display_name: string;
    role: Role;
    locale: "ja" | "en" | null;
    theme: "light" | "dark" | "system" | null;
  }>("SELECT id, login_id, display_name, role, locale, theme FROM app_users WHERE id = ih_current_user_id()");
  const row = r.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    loginId: row.login_id,
    displayName: row.display_name,
    role: row.role,
    locale: row.locale,
    theme: row.theme,
  };
}

export { forbidden };
