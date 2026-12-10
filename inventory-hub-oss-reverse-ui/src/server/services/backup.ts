import { asOwner } from "../db/context.ts";
import type { Database, Sql } from "../db/types.ts";

/**
 * Logical backup of all Inventory Hub data as one JSON document.
 *
 * - Works the same for the embedded (PGlite) and the PostgreSQL driver.
 * - Contains password hashes and the audit log: store backup files like secrets.
 * - Excludes sign-in sessions, login attempts and password-reset links (they are transient).
 * - Restore only into a freshly migrated, empty database (see restoreBackup).
 */
export const BACKUP_FORMAT = "inventory-hub.backup";
export const BACKUP_FORMAT_VERSION = 1;

/** Restore order respects foreign keys. */
export const BACKUP_TABLES = [
  "workspace",
  "setup_state",
  "app_users",
  "categories",
  "locations",
  "units",
  "items",
  "count_sessions",
  "session_revisions",
  "count_lines",
  "duplicate_reviews",
  "export_records",
  "import_jobs",
  "invitations",
  "audit_events",
] as const;
type BackupTable = (typeof BACKUP_TABLES)[number];

export interface BackupDocument {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  createdAt: string;
  migrations: string[];
  counts: Record<BackupTable, number>;
  tables: Record<BackupTable, Record<string, unknown>[]>;
}

async function appliedMigrations(sql: Sql): Promise<string[]> {
  const r = await sql.query<{ version: string }>("SELECT version FROM ih_meta.schema_migrations ORDER BY version");
  return r.rows.map((row) => row.version);
}

export async function createBackup(db: Database): Promise<BackupDocument> {
  // snapshot: a consistent picture of all tables even while the app keeps writing.
  return asOwner(
    db,
    async (sql) => {
      const tables = {} as Record<BackupTable, Record<string, unknown>[]>;
      const counts = {} as Record<BackupTable, number>;
      for (const table of BACKUP_TABLES) {
        const columns = table === "setup_state" ? "id, failed_attempts, consumed_at" : "*";
        const order = table === "audit_events" ? "ORDER BY chain_seq" : "";
        const r = await sql.query<{ row: Record<string, unknown> }>(
          `SELECT row_to_json(t) AS row FROM (SELECT ${columns} FROM ih.${table} ${order}) t`,
        );
        tables[table] = r.rows.map((x) => x.row);
        counts[table] = r.rows.length;
      }
      return {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        createdAt: new Date().toISOString(),
        migrations: await appliedMigrations(sql),
        counts,
        tables,
      };
    },
    { snapshot: true },
  );
}

export class RestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RestoreError";
  }
}

/**
 * Restores a backup into an EMPTY, migrated database in one transaction. Business triggers
 * are relaxed via owner-only maintenance mode; afterwards row counts and the audit hash chain
 * are verified, and any mismatch rolls everything back.
 */
export async function restoreBackup(db: Database, doc: BackupDocument): Promise<Record<BackupTable, number>> {
  if (doc.format !== BACKUP_FORMAT || doc.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new RestoreError("Not an Inventory Hub backup file (format/version mismatch).");
  }
  return asOwner(
    db,
    async (sql) => {
      const migrations = await appliedMigrations(sql);
      if (JSON.stringify(migrations) !== JSON.stringify(doc.migrations)) {
        throw new RestoreError(
          `Schema version mismatch. Backup: ${doc.migrations.join(", ")}. Database: ${migrations.join(", ")}. ` +
            "Restore with the same app version that created the backup.",
        );
      }
      // Every restored table must be empty (the audit log too: a server that was started and received sign-in
      // attempts already has audit rows, whose chain numbers would collide with the backup's).
      const used = await sql.query<{ name: string; n: number }>(
        BACKUP_TABLES.filter((t) => !["workspace", "setup_state", "session_revisions"].includes(t))
          .map((t) => `SELECT '${t}' AS name, (SELECT count(*)::int FROM ih.${t}) AS n`)
          .join(" UNION ALL "),
      );
      const nonEmpty = used.rows.filter((r) => r.n > 0).map((r) => r.name);
      if (nonEmpty.length > 0) {
        throw new RestoreError(
          `The target database already contains data (${nonEmpty.join(", ")}). Restore only into a new, empty database.`,
        );
      }
      await sql.exec("DELETE FROM ih.workspace; DELETE FROM ih.setup_state; DELETE FROM ih.session_revisions;");
      for (const table of BACKUP_TABLES) {
        const rows = doc.tables[table] ?? [];
        for (let i = 0; i < rows.length; i += 500) {
          const chunk = rows.slice(i, i + 500);
          const overriding = table === "audit_events" ? "OVERRIDING SYSTEM VALUE" : "";
          const conflict = table === "session_revisions" ? "ON CONFLICT (session_id) DO UPDATE SET revision = EXCLUDED.revision" : "";
          const columns = table === "setup_state" ? "(id, failed_attempts, consumed_at)" : "";
          const select =
            table === "setup_state"
              ? "SELECT id, failed_attempts, consumed_at FROM json_populate_recordset(NULL::ih.setup_state, $1::json)"
              : `SELECT * FROM json_populate_recordset(NULL::ih.${table}, $1::json)`;
          await sql.query(`INSERT INTO ih.${table} ${columns} ${overriding} ${select} ${conflict}`, [JSON.stringify(chunk)]);
        }
      }
      await sql.exec("SELECT setval(pg_get_serial_sequence('ih.audit_events', 'id'), greatest((SELECT max(id) FROM ih.audit_events), 1))");
      const counts = {} as Record<BackupTable, number>;
      for (const table of BACKUP_TABLES) {
        const r = await sql.query<{ n: number }>(`SELECT count(*)::int AS n FROM ih.${table}`);
        counts[table] = r.rows[0]?.n ?? 0;
        const expected = doc.tables[table]?.length ?? 0;
        if (counts[table] !== expected) {
          throw new RestoreError(`Row count mismatch in ${table}: expected ${expected}, got ${counts[table]}.`);
        }
      }
      const chain = await sql.query<{ broken: string | null }>("SELECT first_broken_seq::text AS broken FROM ih.verify_audit_chain()");
      if (chain.rows[0]?.broken) {
        throw new RestoreError(`Audit log hash chain is broken at entry ${chain.rows[0].broken}. The backup was modified.`);
      }
      return counts;
    },
    { maintenance: true },
  );
}
