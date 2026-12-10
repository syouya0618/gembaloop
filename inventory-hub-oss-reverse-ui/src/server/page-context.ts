import { randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import type { Bootstrap } from "../domain/api.ts";
import { isLocale, LOCALE_COOKIE, type Locale, negotiateLocale, THEME_COOKIE } from "../i18n/index.ts";
import { getAppMode } from "./config.ts";
import { inRequest } from "./db/context.ts";
import { SESSION_COOKIE } from "./http.ts";
import { getDb } from "./runtime.ts";
import { loadMe } from "./services/common.ts";
import { getPublicInfo, type PublicInfo } from "./services/setup.ts";
import { getWorkspace } from "./services/workspace.ts";

export type Theme = "light" | "dark" | "system";

export async function getPreferences(fallback: Locale = "ja"): Promise<{ locale: Locale; theme: Theme }> {
  const jar = await cookies();
  const head = await headers();
  const themeCookie = jar.get(THEME_COOKIE)?.value;
  const theme: Theme = themeCookie === "light" || themeCookie === "dark" || themeCookie === "system" ? themeCookie : "system";
  return { locale: negotiateLocale(jar.get(LOCALE_COOKIE)?.value, head.get("accept-language"), fallback), theme };
}

export type EntryState =
  | { kind: "demo-only" }
  | { kind: "error"; code: string }
  | { kind: "setup"; info: PublicInfo }
  | { kind: "login"; info: PublicInfo }
  | { kind: "app"; boot: Bootstrap; info: PublicInfo };

/** Decides where a visitor belongs: demo-only mode, first-run setup, sign-in or the app. */
export async function getEntryState(): Promise<EntryState> {
  if (getAppMode() === "demo-only") return { kind: "demo-only" };
  try {
    const db = await getDb();
    const requestId = randomUUID();
    const info = await getPublicInfo(db, requestId);
    if (info.needsSetup) return { kind: "setup", info };
    const token = (await cookies()).get(SESSION_COOKIE)?.value ?? null;
    if (!token) return { kind: "login", info };
    const boot = await inRequest(db, { sessionToken: token, requestId }, async (sql) => {
      const me = await loadMe(sql);
      if (!me) return null;
      return { me, workspace: await getWorkspace({ sql, me, requestId }) };
    });
    return boot ? { kind: "app", boot, info } : { kind: "login", info };
  } catch (error) {
    const code = (error as { name?: string }).name === "ConfigError" ? "config_invalid" : "database_unavailable";
    console.error(
      JSON.stringify({ level: "error", event: "page.entry_failed", message: error instanceof Error ? error.message : String(error) }),
    );
    return { kind: "error", code };
  }
}

export function preferredLocale(boot: Bootstrap | null, fallback: Locale): Locale {
  return boot?.me.locale && isLocale(boot.me.locale) ? boot.me.locale : fallback;
}
