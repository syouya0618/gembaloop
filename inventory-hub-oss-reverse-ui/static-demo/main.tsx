/**
 * Entry of the static demo (GitHub Pages): the same <AppRoot> and the same browser-only demo data port as /demo in the
 * Next.js app, built by Vite into plain files. No server, no API, no account; data stays in this browser's storage.
 * The language and theme come from the same cookies the Next.js app uses (read here instead of on a server).
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/app/globals.css";
import type { Theme } from "@/client/app-context.tsx";
import { setAssetBase } from "@/client/barcode.ts";
import { AppRoot } from "@/components/app/app-root.tsx";
import { LOCALE_COOKIE, negotiateLocale, THEME_COOKIE } from "@/i18n/index.ts";

/** The site's path, e.g. "/inventory-hub-oss/" (set by static-demo/vite.config.ts from PAGES_BASE). */
declare const __PAGES_BASE__: string;

function readCookie(name: string): string | undefined {
  for (const part of document.cookie.split("; ")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) return decodeURIComponent(part.slice(eq + 1));
  }
  return undefined;
}

const storedTheme = readCookie(THEME_COOKIE);
const theme: Theme = storedTheme === "light" || storedTheme === "dark" ? storedTheme : "system";
const locale = negotiateLocale(readCookie(LOCALE_COOKIE), navigator.language, "ja");
document.documentElement.dataset.theme = theme;
document.documentElement.lang = locale;
setAssetBase(__PAGES_BASE__);

const container = document.getElementById("root");
if (!container) throw new Error("static demo: #root is missing from demo/index.html");
createRoot(container).render(
  <StrictMode>
    <AppRoot mode="demo" initial={null} initialLocale={locale} initialTheme={theme} basePath={`${__PAGES_BASE__}demo`} />
  </StrictMode>,
);
