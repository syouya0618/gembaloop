/** Shared helpers for the command line tools in this folder (run with Node.js ≥ 22.18, no build step). */
import { existsSync } from "node:fs";
import { ConfigError, parseConfig, type ServerConfig } from "../src/server/config.ts";
import { openDatabase } from "../src/server/db/open.ts";
import type { Database } from "../src/server/db/types.ts";

export function loadEnv(): void {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

export function config(): ServerConfig {
  loadEnv();
  try {
    return parseConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) fail(error.message);
    throw error;
  }
}

/** Opens the database with owner privileges (MIGRATION_DATABASE_URL, falling back to DATABASE_URL). */
export async function openOwnerDb(cfg: ServerConfig = config()): Promise<Database> {
  const url = cfg.MIGRATION_DATABASE_URL ?? cfg.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set. Copy env.example to .env.local and set it (see docs/deployment/configuration.md).");
  try {
    return await openDatabase(url, cfg);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

export function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : "";
}

export function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

export function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

export function describeUrl(url: string | undefined): string {
  if (!url) return "(not set)";
  if (url.startsWith("pglite:")) return `embedded PGlite at ${url.slice(7) || "./data/inventory-hub"}`;
  try {
    const u = new URL(url);
    return `PostgreSQL ${u.hostname}:${u.port || "5432"}${u.pathname} (user ${u.username || "?"}, password ${u.password ? "set" : "not set"})`;
  } catch {
    return "(unparseable URL)";
  }
}
