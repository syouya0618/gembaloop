import type { ServerConfig } from "../config.ts";
import { PgDatabase } from "./pg-driver.ts";
import { PgliteDatabase } from "./pglite-driver.ts";
import type { Database } from "./types.ts";

/** Opens a database from a DATABASE_URL-style string. */
export async function openDatabase(
  url: string,
  config: Pick<ServerConfig, "MIGRATION_DATABASE_URL" | "DB_POOL_MAX" | "DB_STATEMENT_TIMEOUT_MS" | "DB_CONNECT_TIMEOUT_MS">,
): Promise<Database> {
  if (url.startsWith("pglite:")) {
    const location = url.slice("pglite:".length) || "./data/inventory-hub";
    return PgliteDatabase.open(location);
  }
  return new PgDatabase({
    runtimeUrl: url,
    ownerUrl: config.MIGRATION_DATABASE_URL ?? url,
    maxConnections: config.DB_POOL_MAX,
    statementTimeoutMs: config.DB_STATEMENT_TIMEOUT_MS,
    connectTimeoutMs: config.DB_CONNECT_TIMEOUT_MS,
  });
}
