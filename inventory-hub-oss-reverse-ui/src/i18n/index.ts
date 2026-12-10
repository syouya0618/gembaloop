import { en } from "./en.ts";
import { ja, type Messages } from "./ja.ts";

export type Locale = "ja" | "en";
export const LOCALES: Locale[] = ["ja", "en"];
export const LOCALE_COOKIE = "ih_locale";
export const THEME_COOKIE = "ih_theme";

const DICTIONARIES: Record<Locale, Messages> = { ja: ja as unknown as Messages, en };

export function isLocale(value: unknown): value is Locale {
  return value === "ja" || value === "en";
}

/** Chooses a locale from a cookie value, then Accept-Language, then a fallback. */
export function negotiateLocale(cookie: string | undefined, acceptLanguage: string | null, fallback: Locale = "ja"): Locale {
  if (isLocale(cookie)) return cookie;
  const header = (acceptLanguage ?? "").toLowerCase();
  if (header.startsWith("ja")) return "ja";
  if (header.startsWith("en")) return "en";
  return fallback;
}

export type TFunction = (key: string, vars?: Record<string, string | number>) => string;

/** Looks up "section.key" and fills {placeholders}. Unknown keys return the key itself (visible in tests). */
export function createT(locale: Locale): TFunction {
  const dict = DICTIONARIES[locale] as unknown as Record<string, Record<string, string>>;
  return (key, vars) => {
    const [section, name] = key.split(".", 2) as [string, string | undefined];
    const raw = name ? dict[section]?.[name] : undefined;
    if (raw === undefined) return key;
    return vars ? raw.replace(/\{(\w+)\}/g, (_, v: string) => String(vars[v] ?? `{${v}}`)) : raw;
  };
}

export function hasKey(key: string): boolean {
  const [section, name] = key.split(".", 2) as [string, string | undefined];
  const dict = ja as unknown as Record<string, Record<string, string>>;
  return Boolean(name && dict[section]?.[name] !== undefined);
}

export function getDictionary(locale: Locale): Messages {
  return DICTIONARIES[locale];
}

export function formatDateTime(locale: Locale, iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function formatTime(locale: Locale, iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const sameDay = new Date().toDateString() === d.toDateString();
  return new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-GB", {
    ...(sameDay ? {} : { month: "2-digit", day: "2-digit" }),
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

/** Formats a plain calendar date (YYYY-MM-DD) without timezone shifts. */
export function formatDate(locale: Locale, ymd: string | null | undefined): string {
  if (!ymd) return "—";
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  if (!y || !m || !d) return ymd;
  return new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-GB", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatNumber(locale: Locale, value: number): string {
  return new Intl.NumberFormat(locale === "ja" ? "ja-JP" : "en-US").format(value);
}
