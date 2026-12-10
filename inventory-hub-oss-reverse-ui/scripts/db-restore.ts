/**
 * Restores a backup made by `pnpm db:backup` (or the admin screen) into a NEW, EMPTY database.
 *   pnpm db:restore -- <backup.json> --confirm
 * Steps: migrate the target → insert all rows in one transaction → verify row counts and the
 * audit log hash chain → commit. Any problem rolls everything back. It never overwrites data.
 */
import { readFileSync } from "node:fs";
import { migrate } from "../src/server/db/migrate.ts";
import { type BackupDocument, restoreBackup } from "../src/server/services/backup.ts";
import { config, describeUrl, fail, flag, openOwnerDb } from "./_cli.ts";

const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!file) fail("Usage: pnpm db:restore -- <backup.json> --confirm");
if (!flag("confirm")) fail("Add --confirm to restore. The target database must be new and empty.");
const cfg = config();
console.log(`Target: ${describeUrl(cfg.MIGRATION_DATABASE_URL ?? cfg.DATABASE_URL)}`);
let doc: BackupDocument;
try {
  doc = JSON.parse(readFileSync(file, "utf8")) as BackupDocument;
} catch (error) {
  fail(`Cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
}
const db = await openOwnerDb(cfg);
try {
  await migrate(db);
  const counts = await restoreBackup(db, doc);
  console.log(`✓ Restored ${Object.values(counts).reduce((a, b) => a + b, 0)} rows; audit chain verified.`);
  console.log("  Users keep their passwords. Everyone must sign in again.");
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await db.close();
}
