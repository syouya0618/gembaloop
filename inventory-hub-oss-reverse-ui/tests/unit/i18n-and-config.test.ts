import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../../src/i18n/en.ts";
import { createT, hasKey, negotiateLocale } from "../../src/i18n/index.ts";
import { ja } from "../../src/i18n/ja.ts";
import { parseConfig } from "../../src/server/config.ts";
import { AppError, toAppError } from "../../src/server/errors.ts";

type Dict = Record<string, Record<string, string>>;
const flat = (d: Dict) => Object.entries(d).flatMap(([s, keys]) => Object.entries(keys).map(([k, v]) => [`${s}.${k}`, v] as const));
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("translations", () => {
  const jaEntries = new Map(flat(ja as unknown as Dict));
  const enEntries = new Map(flat(en as unknown as Dict));

  it("have identical keys and no empty strings", () => {
    expect([...enEntries.keys()].sort()).toEqual([...jaEntries.keys()].sort());
    for (const [key, value] of [...jaEntries, ...enEntries]) expect(value.trim(), key).not.toBe("");
  });

  it("use the same placeholders in both languages", () => {
    for (const [key, value] of jaEntries) expect(placeholders(enEntries.get(key) ?? ""), key).toEqual(placeholders(value));
  });

  it("every static t('…') key used in the source exists", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|ts)$/.test(name)) files.push(p);
      }
    };
    walk(join(import.meta.dirname, "../../src"));
    const missing: string[] = [];
    for (const file of files) {
      for (const m of readFileSync(file, "utf8").matchAll(/\bt\("([a-z]+\.[A-Za-z0-9_]+)"/g)) {
        if (!hasKey(m[1] as string)) missing.push(`${file}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("fills placeholders and falls back to the key for unknown entries", () => {
    const t = createT("en");
    expect(t("dashboard.pendingAlert", { n: 3 })).toBe("3 not counted");
    expect(t("nope.missing")).toBe("nope.missing");
  });

  it("negotiates the locale: cookie, then Accept-Language, then fallback", () => {
    expect(negotiateLocale("en", "ja-JP", "ja")).toBe("en");
    expect(negotiateLocale(undefined, "ja-JP,ja;q=0.9", "en")).toBe("ja");
    expect(negotiateLocale(undefined, "fr-FR", "en")).toBe("en");
  });
});

/** WCAG 2.x contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(bl);
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

describe("theme tokens (globals.css) meet WCAG AA", () => {
  const css = readFileSync(join(import.meta.dirname, "../../src/app/globals.css"), "utf8");
  const block = (selector: string) => {
    const start = css.indexOf(selector);
    const body = css.slice(start, css.indexOf("}", start));
    return Object.fromEntries([...body.matchAll(/--(\w+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1], m[2]?.toLowerCase()]));
  };
  for (const [name, selector] of [
    ["dark (Midnight Steel)", ':root[data-theme="dark"]'],
    ["light (Arctic Steel)", ':root[data-theme="light"] {'],
  ] as const) {
    it(`${name}`, () => {
      const v = block(selector) as Record<string, string>;
      expect(v.bg).toBeDefined();
      // Body text and muted text on page and panel backgrounds: ≥ 4.5:1
      for (const fg of ["text", "muted"])
        for (const bg of ["bg", "panel", "panel2"])
          expect(contrast(v[fg] as string, v[bg] as string), `${fg}/${bg}`).toBeGreaterThanOrEqual(4.5);
      // Accent text (links, active nav) and warning numbers: ≥ 4.5:1 on panels
      for (const fg of ["accent", "warn", "danger"])
        expect(contrast(v[fg] as string, v.panel as string), `${fg}/panel`).toBeGreaterThanOrEqual(4.5);
      // Text on the primary button and on tinted pills
      expect(contrast(v.accentInk as string, v.accent as string), "accentInk/accent").toBeGreaterThanOrEqual(4.5);
      expect(contrast(v.accent as string, v.accentBg as string), "accent/accentBg").toBeGreaterThanOrEqual(4.5);
      expect(contrast(v.warn as string, v.warnBg as string), "warn/warnBg").toBeGreaterThanOrEqual(4.5);
      // Non-text UI (borders of inputs) ≥ 3:1 is not required for decorative lines; focus outline uses accent:
      expect(contrast(v.accent as string, v.bg as string), "focus ring").toBeGreaterThanOrEqual(3);
    });
  }
});

describe("configuration", () => {
  it("accepts an empty environment (demo-only) with safe defaults", () => {
    const c = parseConfig({});
    expect(c.DATABASE_URL).toBeUndefined();
    expect(c.DB_AUTO_MIGRATE).toBe(true);
    expect(c.TRUST_PROXY).toBe(false);
  });
  it("trims values and parses booleans tolerantly", () => {
    const c = parseConfig({
      DATABASE_URL: " pglite:./data/x \n",
      DB_AUTO_MIGRATE: "false\n",
      TRUST_PROXY: " YES ",
      PUBLIC_ORIGIN: "https://inv.example.com/",
    });
    expect(c.DATABASE_URL).toBe("pglite:./data/x");
    expect(c.DB_AUTO_MIGRATE).toBe(false);
    expect(c.TRUST_PROXY).toBe(true);
    expect(c.PUBLIC_ORIGIN).toBe("https://inv.example.com");
  });
  it("rejects invalid values with a readable message", () => {
    expect(() => parseConfig({ DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
    expect(() => parseConfig({ PUBLIC_ORIGIN: "https://inv.example.com/app" })).toThrow(/PUBLIC_ORIGIN/);
    expect(() => parseConfig({ DB_AUTO_MIGRATE: "maybe" })).toThrow(/DB_AUTO_MIGRATE/);
  });
});

describe("error mapping", () => {
  it("maps database rule violations to stable codes without leaking SQL", () => {
    const e = toAppError(Object.assign(new Error('IH_RULE:session_locked at "SELECT secret"'), { code: "P0001" }));
    expect([e.status, e.code, e.message]).toEqual([409, "session_locked", "session_locked"]);
    expect(
      toAppError(Object.assign(new Error("duplicate key value violates…"), { code: "23505", constraint: "items_sku_key_key" })).code,
    ).toBe("duplicate");
    expect(toAppError(Object.assign(new Error("new row violates row-level security"), { code: "42501" })).status).toBe(403);
    const unknown = toAppError(new Error("password=hunter2 connection failed"));
    expect(unknown.code).toBe("internal");
    expect(unknown.message).not.toContain("hunter2");
    expect(toAppError(new AppError(418, "teapot")).code).toBe("teapot");
  });
});
