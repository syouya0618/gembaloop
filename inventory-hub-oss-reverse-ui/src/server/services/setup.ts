import { writeFileSync } from "node:fs";
import { newSetupCode, setupCodeHash } from "../auth/crypto.ts";
import { asOwner, inRequest } from "../db/context.ts";
import type { Database } from "../db/types.ts";
import { AppError, ruleCodeOf } from "../errors.ts";
import { log } from "../log.ts";
import { loadMe } from "./common.ts";
import { createMaster } from "./masters.ts";

export interface PublicInfo {
  workspaceName: string;
  defaultLocale: "ja" | "en";
  needsSetup: boolean;
}

export async function getPublicInfo(db: Database, requestId: string): Promise<PublicInfo> {
  return inRequest(db, { sessionToken: null, requestId }, async (sql) => {
    const r = await sql.query<{ workspace_name: string; default_locale: "ja" | "en"; needs_setup: boolean }>(
      "SELECT workspace_name, default_locale, needs_setup FROM public_info()",
    );
    const row = r.rows[0];
    if (!row) throw new AppError(500, "internal");
    return { workspaceName: row.workspace_name, defaultLocale: row.default_locale, needsSetup: row.needs_setup };
  });
}

/**
 * When no administrator exists yet, issues a fresh one-time setup code and prints it to the
 * server log (the terminal or `docker compose logs`). The code is never sent over HTTP, so a
 * stranger who reaches a freshly started server cannot claim the administrator account.
 * Requires an owner connection; with a restricted runtime role use `pnpm setup:code`.
 */
export async function ensureSetupCode(db: Database, options: { force?: boolean } = {}): Promise<string | null> {
  try {
    return await asOwner(db, async (sql) => {
      const info = await sql.query<{ needs_setup: boolean }>("SELECT needs_setup FROM public_info()");
      if (!info.rows[0]?.needs_setup && !options.force) return null;
      const code = newSetupCode();
      const r = await sql.query<{ ok: boolean }>("SELECT setup_issue_code($1, interval '24 hours') AS ok", [setupCodeHash(code)]);
      if (!r.rows[0]?.ok) return null;
      printSetupBanner(code);
      return code;
    });
  } catch (error) {
    log.warn("setup.code_not_issued", {
      message: error instanceof Error ? error.message : String(error),
      hint: "Run `pnpm setup:code` with MIGRATION_DATABASE_URL (owner) to issue a setup code.",
    });
    return null;
  }
}

function printSetupBanner(code: string): void {
  // Optional: also write the code to a file readable only by the server's OS user
  // (useful when logs are hard to reach, and for automated end-to-end tests).
  const file = process.env.SETUP_CODE_FILE?.trim();
  if (file) {
    try {
      writeFileSync(file, `${code}\n`, { mode: 0o600 });
    } catch (error) {
      log.warn("setup.code_file_failed", { message: error instanceof Error ? error.message : String(error) });
    }
  }
  const lines = [
    "",
    "==================================================================",
    "  Inventory Hub: first-time setup",
    "  Open the app in your browser and enter this one-time setup code:",
    "",
    `      ${code}`,
    "",
    "  初回セットアップ: ブラウザでアプリを開き、上のコードを入力してください。",
    "  The code is valid for 24 hours. Restarting the server issues a new one.",
    "==================================================================",
    "",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

/** Units created right after setup, so the first manual entry and item can be saved without visiting the masters. */
export const DEFAULT_UNITS: Record<"ja" | "en", string[]> = {
  ja: ["個", "箱", "枚", "kg"],
  en: ["pcs", "box", "sheet", "kg"],
};

/**
 * Adds default units as the new administrator (audited like any master change). Runs after setup has committed;
 * a failure is logged and not fatal — units can always be added in Master data.
 */
export async function seedDefaultUnits(db: Database, requestId: string, sessionToken: string, locale: "ja" | "en"): Promise<void> {
  try {
    await inRequest(db, { sessionToken, requestId }, async (sql) => {
      const me = await loadMe(sql);
      const existing = await sql.query<{ n: number }>("SELECT count(*)::int AS n FROM units");
      if ((existing.rows[0]?.n ?? 0) > 0) return;
      for (const name of DEFAULT_UNITS[locale]) await createMaster({ sql, me, requestId }, "units", { name, isActive: true });
    });
  } catch (error) {
    log.warn("setup.default_units_failed", { requestId, message: error instanceof Error ? error.message : String(error) });
  }
}

export async function completeSetup(
  db: Database,
  requestId: string,
  input: {
    setupCode: string;
    workspaceName: string;
    loginId: string;
    displayName: string;
    passwordHash: string;
    locale: "ja" | "en";
  },
): Promise<string> {
  try {
    return await inRequest(db, { sessionToken: null, requestId }, async (sql) => {
      const r = await sql.query<{ id: string }>("SELECT setup_complete($1, $2, $3, $4, $5, $6) AS id", [
        setupCodeHash(input.setupCode),
        input.loginId,
        input.displayName,
        input.passwordHash,
        input.workspaceName,
        input.locale,
      ]);
      const id = r.rows[0]?.id;
      if (!id) throw new AppError(500, "internal");
      return id;
    });
  } catch (error) {
    if (ruleCodeOf(error) === "setup_code_invalid") {
      await inRequest(db, { sessionToken: null, requestId }, (sql) => sql.query("SELECT setup_register_failure()"));
    }
    throw error;
  }
}
