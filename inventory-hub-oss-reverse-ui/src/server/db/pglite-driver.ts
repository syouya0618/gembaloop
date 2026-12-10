import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Database, QueryResult, Sql } from "./types.ts";

/**
 * Embedded PostgreSQL (PGlite). All queries go through a single in-process connection, so
 * statements from concurrent requests are serialised. Suitable for one server process and a
 * small team; use the "postgres" driver for anything larger.
 */
export class PgliteDatabase implements Database {
  readonly kind = "pglite" as const;
  private readonly lockFile: string | null;
  private readonly db: PGlite;

  private constructor(db: PGlite, lockFile: string | null) {
    this.db = db;
    this.lockFile = lockFile;
  }

  /**
   * @param dataDir directory for persistent data, or "memory" for a throw-away database.
   */
  static async open(dataDir: string): Promise<PgliteDatabase> {
    if (dataDir === "memory") {
      const db = await PGlite.create();
      return new PgliteDatabase(db, null);
    }
    const absolute = resolve(dataDir);
    mkdirSync(dirname(absolute), { recursive: true });
    const lockFile = `${absolute}.lock`;
    acquireLock(lockFile);
    try {
      const db = await PGlite.create({ dataDir: absolute });
      return new PgliteDatabase(db, lockFile);
    } catch (error) {
      releaseLock(lockFile);
      throw error;
    }
  }

  async transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => fn(wrapTx(tx)));
  }

  async withOwnerSession<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    return fn(wrapDb(this.db));
  }

  /** The embedded database has a single (superuser) connection, so this is a normal transaction. */
  async ownerTransaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    return this.transaction(fn);
  }

  async close(): Promise<void> {
    await this.db.close();
    if (this.lockFile) releaseLock(this.lockFile);
  }
}

function wrapTx(tx: Transaction): Sql {
  return {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<QueryResult<T>> {
      const result = await tx.query<T>(text, params as unknown[]);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
    async exec(text: string): Promise<void> {
      await tx.exec(text);
    },
  };
}

function wrapDb(db: PGlite): Sql {
  return {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<QueryResult<T>> {
      const result = await db.query<T>(text, params as unknown[]);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
    async exec(text: string): Promise<void> {
      await db.exec(text);
    },
  };
}

/** PGlite has no cross-process protection, so two processes must never open the same directory. */
function acquireLock(lockFile: string): void {
  if (existsSync(lockFile)) {
    const pid = Number.parseInt(readFileSync(lockFile, "utf8").trim(), 10);
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isAlive(pid)) {
      throw new Error(
        `The embedded database is already opened by another process (pid ${pid}). ` +
          "Stop the running server before using command line tools, or use the admin screen.",
      );
    }
    rmSync(lockFile, { force: true });
  }
  writeFileSync(lockFile, String(process.pid), { flag: "wx" });
}

function releaseLock(lockFile: string): void {
  try {
    const owner = readFileSync(lockFile, "utf8").trim();
    if (owner === String(process.pid)) rmSync(lockFile, { force: true });
  } catch {
    // Lock already gone: nothing to release.
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
