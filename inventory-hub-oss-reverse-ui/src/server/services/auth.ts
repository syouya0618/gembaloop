import { getDummyHash, hashPassword, newToken, tokenHash, verifyPassword } from "../auth/crypto.ts";
import { inRequest } from "../db/context.ts";
import type { Database } from "../db/types.ts";
import { AppError } from "../errors.ts";
import { log } from "../log.ts";
import { audit } from "./common.ts";

export const MAX_FAILURES = 10;

export interface LoginResult {
  token: string;
  userId: string;
}

async function openSession(
  db: Database,
  requestId: string,
  userId: string,
  ttlHours: number,
  userAgent: string,
  action: string,
  details: Record<string, unknown> = {},
): Promise<string> {
  const token = newToken();
  await inRequest(db, { sessionToken: null, requestId }, async (sql) => {
    await sql.query("SELECT auth_create_session($1, $2, make_interval(hours => $3), $4)", [
      userId,
      tokenHash(token),
      ttlHours,
      userAgent.slice(0, 200),
    ]);
    // From here on the audit event is attributed to the freshly signed-in user.
    await sql.query("SELECT set_config('ih.session_token', $1, true)", [token]);
    await audit({ sql, me: null, requestId }, action, { type: "user", id: userId }, details);
  });
  return token;
}

/**
 * Password login. The password is checked in Node.js (scrypt) outside of the database
 * transaction. Unknown ids still run a scrypt verification so response time does not reveal
 * which login ids exist. After MAX_FAILURES failures within 15 minutes the id is locked.
 */
export async function login(
  db: Database,
  requestId: string,
  input: { loginId: string; password: string },
  meta: { userAgent: string; ttlHours: number },
): Promise<LoginResult> {
  const lookup = await inRequest(db, { sessionToken: null, requestId }, async (sql) => {
    const r = await sql.query<{
      user_id: string | null;
      password_hash: string | null;
      status: string | null;
      recent_failures: number;
    }>("SELECT user_id, password_hash, status, recent_failures FROM auth_lookup($1)", [input.loginId]);
    return r.rows[0];
  });
  if (!lookup) throw new AppError(500, "internal");
  if (lookup.recent_failures >= MAX_FAILURES) {
    await getDummyHash().then((h) => verifyPassword(input.password, h));
    throw new AppError(429, "too_many_attempts");
  }
  const valid = await verifyPassword(input.password, lookup.password_hash ?? (await getDummyHash()));
  const ok = valid && lookup.user_id !== null && lookup.status === "active";
  if (!ok) {
    await inRequest(db, { sessionToken: null, requestId }, async (sql) => {
      await sql.query("SELECT auth_record_attempt($1, false)", [input.loginId]);
      // The audit log is append-only and never pruned, so only failures against existing accounts are recorded
      // there; attempts with unknown login IDs (guessing, spraying) go to the server log instead.
      if (lookup.user_id) {
        await audit(
          { sql, me: null, requestId },
          "auth.login_failed",
          { type: "user", id: null },
          { login_id: input.loginId.slice(0, 64), reason: lookup.status !== "active" ? "disabled" : "credentials" },
          "anonymous",
        );
      } else {
        log.info("auth.login_failed_unknown_id", { requestId });
      }
    });
    throw new AppError(401, "invalid_credentials");
  }
  await inRequest(db, { sessionToken: null, requestId }, (sql) => sql.query("SELECT auth_record_attempt($1, true)", [input.loginId]));
  const userId = lookup.user_id as string;
  const token = await openSession(db, requestId, userId, meta.ttlHours, meta.userAgent, "auth.login");
  return { token, userId };
}

export async function logout(db: Database, requestId: string, token: string): Promise<void> {
  await inRequest(db, { sessionToken: token, requestId }, async (sql) => {
    await audit({ sql, me: null, requestId }, "auth.logout", { type: "user" });
    await sql.query("SELECT auth_revoke_current()");
  });
}

export async function signInAfterSetup(
  db: Database,
  requestId: string,
  userId: string,
  meta: { userAgent: string; ttlHours: number },
): Promise<string> {
  return openSession(db, requestId, userId, meta.ttlHours, meta.userAgent, "auth.login", { via: "setup" });
}

export async function peekInvitation(db: Database, requestId: string, token: string) {
  return inRequest(db, { sessionToken: null, requestId }, async (sql) => {
    const r = await sql.query<{
      login_id: string;
      display_name: string | null;
      role: string;
      valid: boolean;
      workspace_name: string;
    }>("SELECT login_id, display_name, role, valid, workspace_name FROM invitation_peek($1)", [tokenHash(token)]);
    const row = r.rows[0];
    if (!row?.valid) throw new AppError(410, "invitation_invalid");
    return { loginId: row.login_id, displayName: row.display_name, role: row.role, workspaceName: row.workspace_name };
  });
}

export async function acceptInvitation(
  db: Database,
  requestId: string,
  input: { token: string; displayName: string; password: string },
  meta: { userAgent: string; ttlHours: number },
): Promise<LoginResult> {
  const passwordHash = await hashPassword(input.password);
  const userId = await inRequest(db, { sessionToken: null, requestId }, async (sql) => {
    const r = await sql.query<{ id: string }>("SELECT invitation_accept($1, $2, $3) AS id", [
      tokenHash(input.token),
      input.displayName,
      passwordHash,
    ]);
    return r.rows[0]?.id;
  });
  if (!userId) throw new AppError(500, "internal");
  const token = await openSession(db, requestId, userId, meta.ttlHours, meta.userAgent, "auth.login", { via: "invitation" });
  return { token, userId };
}

export async function peekPasswordReset(db: Database, requestId: string, token: string) {
  return inRequest(db, { sessionToken: null, requestId }, async (sql) => {
    const r = await sql.query<{ login_id: string; valid: boolean }>("SELECT login_id, valid FROM password_reset_peek($1)", [
      tokenHash(token),
    ]);
    const row = r.rows[0];
    if (!row?.valid) throw new AppError(410, "reset_invalid");
    return { loginId: row.login_id };
  });
}

export async function consumePasswordReset(db: Database, requestId: string, input: { token: string; password: string }): Promise<void> {
  const passwordHash = await hashPassword(input.password);
  await inRequest(db, { sessionToken: null, requestId }, (sql) =>
    sql.query("SELECT password_reset_consume($1, $2)", [tokenHash(input.token), passwordHash]),
  );
}
