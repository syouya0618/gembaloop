/**
 * Issues a new one-time setup code (only while no administrator exists).
 * Use this when you missed the code printed at server start.  Usage: pnpm setup:code
 * With the embedded database, stop the server first (or simply restart it: it prints a new code).
 */
import { migrate } from "../src/server/db/migrate.ts";
import { ensureSetupCode } from "../src/server/services/setup.ts";
import { openOwnerDb } from "./_cli.ts";

const db = await openOwnerDb();
try {
  await migrate(db);
  const code = await ensureSetupCode(db);
  if (!code) console.log("✓ Setup is already complete (an administrator exists). Use `pnpm admin:reset-link` to recover access.");
} finally {
  await db.close();
}
