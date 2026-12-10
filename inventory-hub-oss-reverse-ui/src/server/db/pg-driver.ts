import pg from "pg";
import type { Database, QueryResult, Sql } from "./types.ts";

// Keep timestamps as JS Date (default) but never let DATE columns become local-midnight Dates.
pg.types.setTypeParser(1082, (value: string) => value);

export interface PgOptions {
  runtimeUrl: string;
  ownerUrl: string;
  maxConnections: number;
  statementTimeoutMs: number;
  connectTimeoutMs: number;
}

/** PostgreSQL server driver (node-postgres connection pool). */
export class PgDatabase implements Database {
  readonly kind = "postgres" as const;
  private readonly pool: pg.Pool;
  private readonly options: PgOptions;

  constructor(options: PgOptions) {
    this.options = options;
    this.pool = new pg.Pool({
      connectionString: options.runtimeUrl,
      max: options.maxConnections,
      connectionTimeoutMillis: options.connectTimeoutMs,
      idleTimeoutMillis: 30_000,
      statement_timeout: options.statementTimeoutMs,
      application_name: "inventory-hub",
    });
    this.pool.on("error", (error) => {
      // An idle client failed (e.g. the server restarted). The pool replaces it on next use.
      console.error(JSON.stringify({ level: "error", event: "db.pool_error", message: error.message }));
    });
  }

  async transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      // The lock-then-read order in createExport/closeSession relies on READ COMMITTED (a new snapshot per statement);
      // state it explicitly so a database default of REPEATABLE READ cannot change the behaviour.
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      const result = await fn(wrap(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The connection itself failed: discard it instead of returning it to the pool.
        broken = true;
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }

  async withOwnerSession<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    const client = new pg.Client({
      connectionString: this.options.ownerUrl,
      connectionTimeoutMillis: this.options.connectTimeoutMs,
      application_name: "inventory-hub-maintenance",
    });
    await client.connect();
    try {
      return await fn(wrap(client));
    } finally {
      await client.end();
    }
  }

  async ownerTransaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    return this.withOwnerSession(async (sql) => {
      await sql.exec("BEGIN ISOLATION LEVEL READ COMMITTED");
      try {
        const result = await fn(sql);
        await sql.exec("COMMIT");
        return result;
      } catch (error) {
        await sql.exec("ROLLBACK").catch(() => undefined);
        throw error;
      }
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function wrap(client: pg.ClientBase): Sql {
  return {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<QueryResult<T>> {
      const result = await client.query(text, params as unknown[]);
      return { rows: result.rows as T[], rowCount: result.rowCount ?? result.rows.length };
    },
    async exec(text: string): Promise<void> {
      await client.query(text);
    },
  };
}
