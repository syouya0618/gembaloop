/**
 * Minimal database abstraction shared by the two supported drivers:
 *  - "postgres": a PostgreSQL server reached through node-postgres (production, Docker, managed DBs)
 *  - "pglite":   PostgreSQL compiled to WebAssembly running inside the Node.js process
 *                (zero-install local mode, automated tests)
 *
 * Both drivers execute the same SQL. Keep queries portable:
 *  - cast bigint/count results to ::int or ::text
 *  - cast date columns to ::text (avoid timezone shifts in JS Date)
 *  - never return bytea; encode it to hex in SQL
 */
export type DriverKind = "postgres" | "pglite";

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<QueryResult<T>>;
  /** Executes one or more statements without parameters (simple query protocol). */
  exec(text: string): Promise<void>;
}

export interface Database {
  readonly kind: DriverKind;
  /** Runs fn inside BEGIN/COMMIT on one connection. Rolls back when fn throws. */
  transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  /** One owner-privileged connection outside of a transaction (migrations, maintenance). */
  withOwnerSession<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  /** BEGIN/COMMIT on an owner-privileged connection (backup, restore, setup code). */
  ownerTransaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
