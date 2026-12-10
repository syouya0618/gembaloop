/**
 * Emergency access recovery for operators with server access (e.g. the only admin forgot the
 * password). Creates a one-time password reset link valid for 24 hours.
 *   pnpm admin:reset-link -- --login <login-id> [--origin https://inventory.example.com]
 */
import { newToken, tokenHash } from "../src/server/auth/crypto.ts";
import { asOwner } from "../src/server/db/context.ts";
import { arg, config, fail, openOwnerDb } from "./_cli.ts";

const cfg = config();
const login = arg("login")?.trim().toLowerCase();
if (!login) fail("Pass --login <login-id>.");
const origin = arg("origin") || cfg.PUBLIC_ORIGIN || "http://localhost:3000";
const db = await openOwnerDb(cfg);
try {
  const token = newToken();
  await asOwner(db, async (sql) => {
    const user = await sql.query<{ id: string; status: string }>("SELECT id, status FROM app_users WHERE login_id = $1", [login]);
    const row = user.rows[0];
    if (!row) fail(`No user with login id "${login}".`);
    if (row.status !== "active")
      fail(`User "${login}" is disabled. Re-enable it first (SQL: UPDATE ih.app_users SET status='active' ...).`);
    await sql.query("UPDATE password_resets SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL", [
      row.id,
    ]);
    await sql.query(
      "INSERT INTO password_resets (token_hash, user_id, created_by, expires_at) VALUES ($1, $2, NULL, now() + interval '24 hours')",
      [tokenHash(token), row.id],
    );
    await sql.query("SELECT ih_audit('user.reset_link', 'user', $1, NULL, $2::jsonb, 'cli')", [
      row.id,
      JSON.stringify({ login_id: login, via: "cli" }),
    ]);
  });
  console.log("✓ One-time password reset link (valid 24 h). Give it only to the account owner:");
  console.log(`  ${origin}/reset#${token}`);
} finally {
  await db.close();
}
