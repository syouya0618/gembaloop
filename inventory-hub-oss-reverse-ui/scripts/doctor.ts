/**
 * Diagnoses a local or server installation and explains how to fix problems.
 *   pnpm doctor
 * Never prints secret values (passwords, full connection strings).
 */
import { existsSync } from "node:fs";
import { ConfigError, parseConfig } from "../src/server/config.ts";
import { migrationStatus } from "../src/server/db/migrate.ts";
import { openDatabase } from "../src/server/db/open.ts";
import { describeUrl, loadEnv } from "./_cli.ts";

let problems = 0;
const ok = (msg: string) => console.log(`✓ ${msg}`);
const warn = (msg: string, hint: string) => console.log(`! ${msg}\n    → ${hint}`);
const bad = (msg: string, hint: string) => {
  problems += 1;
  console.log(`✗ ${msg}\n    → ${hint}`);
};

loadEnv();
const [major, minor] = process.versions.node.split(".").map(Number) as [number, number];
if (major > 22 || (major === 22 && minor >= 18)) ok(`Node.js ${process.versions.node}`);
else bad(`Node.js ${process.versions.node} is too old`, "Install Node.js 22.18 or newer (24 LTS recommended).");

let cfg: ReturnType<typeof parseConfig> | null = null;
try {
  cfg = parseConfig(process.env);
  ok("Configuration values are valid");
} catch (error) {
  if (error instanceof ConfigError) bad("Configuration is invalid", error.issues.join("; "));
  else throw error;
}

if (existsSync("public/vendor/zxing/zxing_reader.wasm")) ok("Barcode reader (zxing WebAssembly) is in place");
else bad("Barcode reader file missing", "Run `pnpm install` (it copies public/vendor/zxing/zxing_reader.wasm).");

if (cfg) {
  if (!cfg.DATABASE_URL) {
    warn(
      "DATABASE_URL is not set: only the browser demo is available",
      "Set DATABASE_URL in .env.local (template: env.example) to enable shared use.",
    );
  } else {
    console.log(`  database: ${describeUrl(cfg.DATABASE_URL)}`);
    if (cfg.MIGRATION_DATABASE_URL) console.log(`  migrations as: ${describeUrl(cfg.MIGRATION_DATABASE_URL)}`);
    try {
      const db = await openDatabase(cfg.MIGRATION_DATABASE_URL ?? cfg.DATABASE_URL, cfg);
      try {
        const status = await migrationStatus(db);
        ok("Database connection works");
        if (status.pending.length === 0) ok(`Schema is up to date (${status.applied.length} migrations)`);
        else warn(`${status.pending.length} migration(s) pending`, "They run automatically at server start, or run `pnpm db:migrate`.");
        if (db.kind === "postgres" && status.applied.length > 0) {
          const roles = await db.withOwnerSession((sql) =>
            sql.query<{ superuser: boolean; bypass: boolean; owner: boolean }>(
              `SELECT r.rolsuper AS superuser, r.rolbypassrls AS bypass,
                      pg_has_role(current_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'ih'), 'MEMBER') AS owner
                 FROM pg_roles r WHERE r.rolname = current_user`,
            ),
          );
          const r = roles.rows[0];
          if (r && !cfg.MIGRATION_DATABASE_URL && (r.superuser || r.owner)) {
            warn(
              "The app connects as the schema owner/superuser",
              "Works, but for defence in depth create a restricted runtime role: see docs/deployment/configuration.md#runtime-role.",
            );
          }
        }
        if (status.applied.length > 0) {
          const info = await db.ownerTransaction((sql) => sql.query<{ needs_setup: boolean }>("SELECT needs_setup FROM ih.public_info()"));
          if (info.rows[0]?.needs_setup)
            warn("No administrator yet", "Start the server and use the setup code it prints (or `pnpm setup:code`).");
          else ok("An administrator exists");
        }
      } finally {
        await db.close();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      bad(
        `Cannot open the database: ${message.replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***")}`,
        message.includes("already opened by another process")
          ? "Stop the running server before using command line tools with the embedded database."
          : "Check host, port, user, password and that the database exists. See docs/troubleshooting/README.md",
      );
    }
  }
  if (!cfg.PUBLIC_ORIGIN) {
    warn(
      "PUBLIC_ORIGIN is not set",
      "Recommended in production (e.g. https://inventory.example.com) for invitation links and CSRF checks.",
    );
  } else if (!cfg.PUBLIC_ORIGIN.startsWith("https://") && !/localhost|127\.0\.0\.1/.test(cfg.PUBLIC_ORIGIN)) {
    warn("PUBLIC_ORIGIN is not HTTPS", "Browsers allow the camera only over HTTPS. See docs/deployment/self-hosting.md#https.");
  } else {
    ok(`PUBLIC_ORIGIN ${cfg.PUBLIC_ORIGIN}`);
  }
}

console.log(problems === 0 ? "\nNo blocking problems found." : `\n${problems} problem(s) found.`);
process.exit(problems === 0 ? 0 : 1);
