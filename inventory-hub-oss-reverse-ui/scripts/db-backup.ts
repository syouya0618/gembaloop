/**
 * Writes a full logical backup (JSON) of all Inventory Hub data.
 *   pnpm db:backup [-- --out backups/my-backup.json]
 * The file contains password hashes and the audit log: store it like a secret.
 * With the embedded database the server must be stopped (or use Settings → Data & backup).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createBackup } from "../src/server/services/backup.ts";
import { arg, openOwnerDb } from "./_cli.ts";

const db = await openOwnerDb();
try {
  const backup = await createBackup(db);
  const stamp = backup.createdAt.slice(0, 19).replace(/[-:T]/g, "");
  const out = resolve(arg("out") || `backups/inventory-hub-backup-${stamp}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(backup), { mode: 0o600 });
  const total = Object.values(backup.counts).reduce((a, b) => a + b, 0);
  console.log(`✓ Backup written: ${out}`);
  console.log(
    `  ${total} rows · ${Object.entries(backup.counts)
      .map(([t, n]) => `${t}=${n}`)
      .join(" ")}`,
  );
} finally {
  await db.close();
}
