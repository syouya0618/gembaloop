import type { Role } from "../../domain/types.ts";
import { hashPassword, newToken, tokenHash, verifyPassword } from "../auth/crypto.ts";
import { AppError, conflict, notFound } from "../errors.ts";
import { audit, type Ctx, iso, isoRequired, loadMe, requireRole, requireUser } from "./common.ts";

export interface UserEntry {
  id: string;
  loginId: string;
  displayName: string;
  role: Role;
  status: "active" | "disabled";
  createdAt: string;
  version: number;
}

export async function listUsers(ctx: Ctx): Promise<UserEntry[]> {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query<{
    id: string;
    login_id: string;
    display_name: string;
    role: Role;
    status: "active" | "disabled";
    created_at: unknown;
    version: number;
  }>("SELECT id, login_id, display_name, role, status, created_at, version FROM app_users ORDER BY status, role, login_id");
  return r.rows.map((u) => ({
    id: u.id,
    loginId: u.login_id,
    displayName: u.display_name,
    role: u.role,
    status: u.status,
    createdAt: isoRequired(u.created_at),
    version: u.version,
  }));
}

export async function updateUser(
  ctx: Ctx,
  id: string,
  input: { role: Role; status: "active" | "disabled"; expectedVersion: number },
): Promise<UserEntry> {
  requireRole(ctx, "admin");
  const before = (await listUsers(ctx)).find((u) => u.id === id);
  if (!before) throw notFound("user_not_found");
  if (id === ctx.me.id && (input.role !== before.role || input.status !== before.status)) {
    throw new AppError(409, "self_role_change");
  }
  const r = await ctx.sql.query("UPDATE app_users SET role = $3, status = $4 WHERE id = $1 AND version = $2", [
    id,
    input.expectedVersion,
    input.role,
    input.status,
  ]);
  if (r.rowCount === 0) throw conflict("version_conflict", { current: before });
  await audit(
    ctx,
    "user.update",
    { type: "user", id },
    {
      before: { role: before.role, status: before.status },
      after: { role: input.role, status: input.status },
    },
  );
  return (await listUsers(ctx)).find((u) => u.id === id) as UserEntry;
}

export interface InvitationEntry {
  id: string;
  loginId: string;
  displayName: string | null;
  role: Role;
  createdAt: string;
  expiresAt: string;
  createdByName: string | null;
}

export async function listInvitations(ctx: Ctx): Promise<InvitationEntry[]> {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query<{
    id: string;
    login_id: string;
    display_name: string | null;
    role: Role;
    created_at: unknown;
    expires_at: unknown;
    created_by_name: string | null;
  }>(
    `SELECT i.id, i.login_id, i.display_name, i.role, i.created_at, i.expires_at, u.display_name AS created_by_name
       FROM invitations i LEFT JOIN user_directory u ON u.id = i.created_by
      WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
      ORDER BY i.created_at DESC`,
  );
  return r.rows.map((i) => ({
    id: i.id,
    loginId: i.login_id,
    displayName: i.display_name,
    role: i.role,
    createdAt: isoRequired(i.created_at),
    expiresAt: isoRequired(i.expires_at),
    createdByName: i.created_by_name,
  }));
}

/**
 * Creates an invitation and returns the secret token ONCE. The link is shown to the admin, who
 * passes it to the new member (chat, printed sheet…). Only its hash is stored.
 */
export async function createInvitation(
  ctx: Ctx,
  input: { loginId: string; displayName: string | null; role: Role },
): Promise<{ invitation: InvitationEntry; token: string }> {
  requireRole(ctx, "admin");
  const taken = await ctx.sql.query("SELECT 1 FROM app_users WHERE login_id = $1", [input.loginId]);
  if (taken.rowCount > 0) throw new AppError(409, "login_id_taken");
  const token = newToken();
  const r = await ctx.sql.query<{ id: string }>(
    `INSERT INTO invitations (token_hash, login_id, display_name, role, created_by, expires_at)
     VALUES ($1, $2, $3, $4, ih_current_user_id(), now() + interval '7 days') RETURNING id`,
    [tokenHash(token), input.loginId, input.displayName, input.role],
  );
  const id = r.rows[0]?.id as string;
  await audit(ctx, "user.invite", { type: "invitation", id }, { login_id: input.loginId, role: input.role });
  const invitation = (await listInvitations(ctx)).find((i) => i.id === id) as InvitationEntry;
  return { invitation, token };
}

export async function revokeInvitation(ctx: Ctx, id: string): Promise<void> {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query("UPDATE invitations SET revoked_at = now() WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL", [
    id,
  ]);
  if (r.rowCount === 0) throw notFound("invitation_not_found");
  await audit(ctx, "user.invite_revoke", { type: "invitation", id });
}

/** Admin-issued password reset link (no e-mail service needed). Valid for 24 hours. */
export async function createPasswordReset(ctx: Ctx, userId: string): Promise<{ token: string; expiresAt: string }> {
  requireRole(ctx, "admin");
  const user = (await listUsers(ctx)).find((u) => u.id === userId);
  if (!user) throw notFound("user_not_found");
  if (user.status !== "active") throw new AppError(409, "user_inactive");
  await ctx.sql.query("UPDATE password_resets SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL", [
    userId,
  ]);
  const token = newToken();
  const r = await ctx.sql.query<{ expires_at: unknown }>(
    `INSERT INTO password_resets (token_hash, user_id, created_by, expires_at)
     VALUES ($1, $2, ih_current_user_id(), now() + interval '24 hours') RETURNING expires_at`,
    [tokenHash(token), userId],
  );
  await audit(ctx, "user.reset_link", { type: "user", id: userId }, { login_id: user.loginId });
  return { token, expiresAt: iso(r.rows[0]?.expires_at) ?? "" };
}

export async function updateProfile(
  ctx: Ctx,
  input: { displayName: string; locale: "ja" | "en" | null; theme: "light" | "dark" | "system" | null },
) {
  requireUser(ctx);
  await ctx.sql.query("UPDATE app_users SET display_name = $1, locale = $2, theme = $3 WHERE id = ih_current_user_id()", [
    input.displayName,
    input.locale,
    input.theme,
  ]);
  await audit(
    ctx,
    "user.profile_update",
    { type: "user", id: ctx.me.id },
    {
      display_name: input.displayName,
      locale: input.locale,
      theme: input.theme,
    },
  );
  return loadMe(ctx.sql);
}

export async function changePassword(ctx: Ctx, input: { currentPassword: string; newPassword: string }): Promise<void> {
  requireUser(ctx);
  const r = await ctx.sql.query<{ h: string | null }>("SELECT my_password_hash() AS h");
  const current = r.rows[0]?.h;
  if (!current || !(await verifyPassword(input.currentPassword, current))) {
    throw new AppError(422, "validation", "validation", { currentPassword: "password_incorrect" });
  }
  const next = await hashPassword(input.newPassword);
  await ctx.sql.query("UPDATE app_users SET password_hash = $1 WHERE id = ih_current_user_id()", [next]);
  await audit(ctx, "user.password_change", { type: "user", id: ctx.me.id });
}
