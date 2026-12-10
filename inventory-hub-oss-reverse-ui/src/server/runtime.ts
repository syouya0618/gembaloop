import { getConfig } from "./config.ts";
import { migrate } from "./db/migrate.ts";
import { openDatabase } from "./db/open.ts";
import type { Database } from "./db/types.ts";
import { log } from "./log.ts";
import { ensureSetupCode } from "./services/setup.ts";

/**
 * Process-wide database handle. Stored on globalThis so that Next.js module re-evaluation
 * (development hot reload, separate route bundles) never opens the embedded database twice.
 */
interface RuntimeState {
  ready?: Promise<Database>;
}

const KEY = Symbol.for("inventory-hub.runtime");
const registry = globalThis as Record<symbol, RuntimeState | undefined>;
registry[KEY] ??= {};
const state = registry[KEY] as RuntimeState;

export class NotConfiguredError extends Error {
  constructor() {
    super("DATABASE_URL is not set");
    this.name = "NotConfiguredError";
  }
}

export function getDb(): Promise<Database> {
  state.ready ??= init().catch((error: unknown) => {
    state.ready = undefined;
    throw error;
  });
  return state.ready;
}

async function init(): Promise<Database> {
  const config = getConfig();
  if (!config.DATABASE_URL) throw new NotConfiguredError();
  const db = await openDatabase(config.DATABASE_URL, config);
  try {
    if (config.DB_AUTO_MIGRATE) {
      const result = await migrate(db);
      if (result.applied.length > 0) log.info("db.migrated", { applied: result.applied });
    }
    await ensureSetupCode(db);
  } catch (error) {
    log.error("db.init_failed", { message: error instanceof Error ? error.message : String(error) });
    await db.close().catch(() => undefined);
    throw error;
  }
  log.info("db.ready", { driver: db.kind });
  return db;
}

/** For tests and CLI tools that manage their own database handle. */
export function setDbForTesting(db: Database | undefined): void {
  state.ready = db ? Promise.resolve(db) : undefined;
}
