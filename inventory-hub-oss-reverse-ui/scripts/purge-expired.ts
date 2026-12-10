/**
 * Permanently deletes soft-deleted count sessions older than the retention period.
 * Dry run by default; pass --yes to delete.   pnpm purge:expired [-- --yes]
 * Safe to schedule (cron / Task Scheduler) once a day.
 */
import { asOwner } from "../src/server/db/context.ts";
import { flag, openOwnerDb } from "./_cli.ts";

const apply = flag("yes");
const db = await openOwnerDb();
try {
  const rows = await asOwner(db, (sql) =>
    sql.query<{ session_id: string; session_name: string; deleted_at: Date }>(
      "SELECT session_id, session_name, deleted_at FROM purge_expired_sessions($1)",
      [!apply],
    ),
  );
  if (rows.rows.length === 0) console.log("✓ Nothing to purge.");
  for (const r of rows.rows)
    console.log(`${apply ? "purged" : "would purge"}: ${r.session_name} (deleted ${new Date(r.deleted_at).toISOString()})`);
  if (!apply && rows.rows.length > 0) console.log("Dry run only. Re-run with --yes to delete permanently.");
} finally {
  await db.close();
}
