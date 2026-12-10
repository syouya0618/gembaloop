import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Database, Sql } from "./types.ts";

export interface MigrationFile {
  version: string;
  checksum: string;
  sql: string;
}

// The turbopackIgnore comments stop the bundler from tracing the whole project for these
// runtime-only file reads (migrations are shipped via outputFileTracingIncludes in next.config.ts).
export function defaultMigrationsDir(): string {
  return resolve(/* turbopackIgnore: true */ process.cwd(), "db", "migrations");
}

export function loadMigrations(dir: string = defaultMigrationsDir()): MigrationFile[] {
  return readdirSync(/* turbopackIgnore: true */ dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = readFileSync(/* turbopackIgnore: true */ join(dir, file), "utf8");
      return {
        version: file.replace(/\.sql$/, ""),
        checksum: createHash("sha256").update(sql).digest("hex"),
        sql,
      };
    });
}

const LOCK_KEY = 724_100_318;

/**
 * Applies pending migrations in order, each in its own transaction.
 * A cluster-wide advisory lock makes concurrent starts (several containers) safe.
 * Refuses to continue when an already applied migration file was modified.
 */
export async function migrate(
  db: Database,
  migrations: MigrationFile[] = loadMigrations(),
): Promise<{ applied: string[]; alreadyApplied: number }> {
  return db.withOwnerSession(async (sql) => {
    await sql.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    try {
      await sql.exec(`
        CREATE SCHEMA IF NOT EXISTS ih_meta;
        REVOKE ALL ON SCHEMA ih_meta FROM PUBLIC;
        CREATE TABLE IF NOT EXISTS ih_meta.schema_migrations (
          version text PRIMARY KEY,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        );
      `);
      const done = await sql.query<{ version: string; checksum: string }>(
        "SELECT version, checksum FROM ih_meta.schema_migrations ORDER BY version",
      );
      const known = new Map(done.rows.map((r) => [r.version, r.checksum]));
      for (const [version, checksum] of known) {
        const file = migrations.find((m) => m.version === version);
        if (!file) {
          throw new Error(`Database has migration ${version} that is missing from db/migrations (newer app version?).`);
        }
        if (file.checksum !== checksum) {
          throw new Error(`Migration ${version} was modified after it was applied. Never edit applied migrations; add a new one.`);
        }
      }
      const applied: string[] = [];
      for (const m of migrations) {
        if (known.has(m.version)) continue;
        await applyOne(sql, m);
        applied.push(m.version);
      }
      return { applied, alreadyApplied: known.size };
    } finally {
      await sql.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
      await sql.exec("RESET search_path; RESET ROLE;");
    }
  });
}

async function applyOne(sql: Sql, m: MigrationFile): Promise<void> {
  await sql.exec("BEGIN");
  try {
    await sql.exec(m.sql);
    await sql.query("INSERT INTO ih_meta.schema_migrations (version, checksum) VALUES ($1, $2)", [m.version, m.checksum]);
    await sql.exec("COMMIT");
  } catch (error) {
    await sql.exec("ROLLBACK");
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Migration ${m.version} failed and was rolled back: ${message}`);
  }
}

export async function migrationStatus(
  db: Database,
  migrations: MigrationFile[] = loadMigrations(),
): Promise<{ pending: string[]; applied: string[] }> {
  return db.withOwnerSession(async (sql) => {
    const exists = await sql.query<{ ok: boolean }>("SELECT to_regclass('ih_meta.schema_migrations') IS NOT NULL AS ok");
    if (!exists.rows[0]?.ok) return { pending: migrations.map((m) => m.version), applied: [] };
    const done = await sql.query<{ version: string }>("SELECT version FROM ih_meta.schema_migrations");
    const applied = done.rows.map((r) => r.version);
    return { pending: migrations.filter((m) => !applied.includes(m.version)).map((m) => m.version), applied };
  });
}
