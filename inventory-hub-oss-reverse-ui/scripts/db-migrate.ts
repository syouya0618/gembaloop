/** Applies pending database migrations.  Usage: pnpm db:migrate [--status] */
import { migrate, migrationStatus } from "../src/server/db/migrate.ts";
import { config, describeUrl, flag, openOwnerDb } from "./_cli.ts";

const cfg = config();
console.log(`Database: ${describeUrl(cfg.MIGRATION_DATABASE_URL ?? cfg.DATABASE_URL)}`);
const db = await openOwnerDb(cfg);
try {
  if (flag("status")) {
    const s = await migrationStatus(db);
    console.log(`applied: ${s.applied.join(", ") || "-"}`);
    console.log(`pending: ${s.pending.join(", ") || "-"}`);
  } else {
    const r = await migrate(db);
    console.log(r.applied.length ? `✓ applied ${r.applied.join(", ")}` : `✓ up to date (${r.alreadyApplied} migrations)`);
  }
} finally {
  await db.close();
}
