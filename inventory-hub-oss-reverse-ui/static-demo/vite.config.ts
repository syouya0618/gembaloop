/**
 * Static build of the browser demo for GitHub Pages:   pnpm build:pages   → .build/pages
 * It bundles the same <AppRoot>, screens and demo data port as /demo in the Next.js app; only `next/link` and
 * `next/navigation` are replaced by the small stand-ins in this folder. Output layout (PAGES_BASE = "/<repository>/"):
 *   index.html           → forwards to demo/
 *   demo/index.html      → the demo; demo/<screen>/index.html for every screen, so reloads and deep links answer 200
 *   404.html             → "not found" with a link to the demo
 *   assets/…, vendor/zxing/zxing_reader.wasm (barcode reader, never from a CDN)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { pagesBase } from "./pages-base.ts";
import { barcodeReaderNotices } from "./zxing-notices.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const src = join(repo, "src");
const outDir = join(repo, ".build", "pages");
const base = pagesBase();

/** Screens of <AppRoot> besides the dashboard. tests/pages checks every navigation link of the app against these pages. */
const SCREENS = ["count", "sessions", "duplicates", "masters", "settings", "users", "audit", "help"];

const REDIRECT_PAGE = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="0; url=demo/" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Inventory Hub</title>
  </head>
  <body>
    <p><a href="demo/">Inventory Hub — デモを開く / open the demo</a></p>
  </body>
</html>
`;

const NOT_FOUND_PAGE = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Inventory Hub — 404</title>
  </head>
  <body>
    <h1>404</h1>
    <p>ページが見つかりません。 / Page not found.</p>
    <p><a href="${base}demo/">Inventory Hub — デモを開く / open the demo</a></p>
  </body>
</html>
`;

function staticDemo(): Plugin {
  return {
    name: "inventory-hub-static-demo",
    enforce: "pre",
    resolveId(source, importer) {
      // Another Next.js module would need a server: fail the build instead of publishing a page that breaks.
      if (source === "next" || source.startsWith("next/")) {
        this.error(`${source} (imported by ${importer ?? "?"}) has no stand-in in the static demo`);
      }
      return null;
    },
    load(id) {
      const file = id.split("?")[0] ?? id;
      const serverCode = file.startsWith(join(src, "server") + sep);
      const nextApp = file.startsWith(join(src, "app") + sep) && !file.endsWith(`${sep}globals.css`);
      if (serverCode || nextApp) this.error(`${file} is server or Next.js route code and must not be in the static demo`);
      return null;
    },
    generateBundle() {
      const wasm = join(repo, "public", "vendor", "zxing", "zxing_reader.wasm");
      if (!existsSync(wasm)) this.error("public/vendor/zxing/zxing_reader.wasm is missing: run pnpm install (postinstall copies it)");
      const bytes = readFileSync(wasm);
      const detector = JSON.parse(readFileSync(join(repo, "node_modules", "barcode-detector", "package.json"), "utf8")) as {
        version: string;
      };
      this.emitFile({ type: "asset", fileName: "vendor/zxing/zxing_reader.wasm", source: bytes });
      for (const notice of barcodeReaderNotices(bytes, detector.version)) {
        this.emitFile({ type: "asset", ...notice });
      }
    },
    writeBundle() {
      const page = readFileSync(join(outDir, "demo", "index.html"), "utf8");
      for (const screen of SCREENS) {
        mkdirSync(join(outDir, "demo", screen), { recursive: true });
        writeFileSync(join(outDir, "demo", screen, "index.html"), page);
      }
      writeFileSync(join(outDir, "index.html"), REDIRECT_PAGE);
      writeFileSync(join(outDir, "404.html"), NOT_FOUND_PAGE);
    },
  };
}

export default defineConfig({
  root: here,
  base,
  publicDir: false,
  // Never read .env files: nothing from the environment may end up in a public bundle.
  envDir: false,
  define: { __PAGES_BASE__: JSON.stringify(base) },
  resolve: {
    alias: [
      { find: /^next\/link$/, replacement: join(here, "next-link.tsx") },
      { find: /^next\/navigation$/, replacement: join(here, "next-navigation.ts") },
      { find: /^@\//, replacement: `${src}/` },
    ],
  },
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  plugins: [staticDemo()],
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: false,
    reportCompressedSize: false,
    // One chunk holds React, every screen and both languages (about 540 kB, about 160 kB compressed); fine for a demo.
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      input: join(here, "demo", "index.html"),
      onwarn(warning, warn) {
        // "use client" marks components for Next.js; in this browser-only bundle it has no meaning.
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes('"use client"')) return;
        warn(warning);
      },
    },
  },
});
