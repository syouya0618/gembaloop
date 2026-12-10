import type { Database, Sql } from "./types.ts";

export interface RequestContext {
  /** Raw session token from the HttpOnly cookie, or null for anonymous requests. */
  sessionToken: string | null;
  requestId: string;
}

/**
 * Runs fn in one transaction as the restricted role "ih_app".
 * Row Level Security then evaluates every statement for the user that owns the session token.
 * The token is only stored in a transaction-local setting and disappears at COMMIT/ROLLBACK.
 */
export async function inRequest<T>(db: Database, ctx: RequestContext, fn: (sql: Sql) => Promise<T>): Promise<T> {
  return db.transaction(async (sql) => {
    await sql.query(
      `SELECT set_config('search_path', 'ih, pg_catalog', true),
              set_config('ih.session_token', $1, true),
              set_config('ih.request_id', $2, true),
              set_config('role', 'ih_app', true)`,
      [ctx.sessionToken ?? "", ctx.requestId.slice(0, 80)],
    );
    return fn(sql);
  });
}

/**
 * Owner connection for maintenance tools (CLI). Business triggers stay active unless
 * maintenance mode is explicitly requested (restore only).
 */
export async function asOwner<T>(
  db: Database,
  fn: (sql: Sql) => Promise<T>,
  options: { maintenance?: boolean; snapshot?: boolean } = {},
): Promise<T> {
  return db.ownerTransaction(async (sql) => {
    if (options.snapshot) {
      // Must be the first statement of the transaction: one consistent view of every table.
      await sql.exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    }
    await sql.query(
      `SELECT set_config('search_path', 'ih, pg_catalog', true),
              set_config('ih.maintenance', $1, true),
              set_config('ih.session_token', '', true)`,
      [options.maintenance ? "on" : "off"],
    );
    return fn(sql);
  });
}
