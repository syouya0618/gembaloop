import { defineConfig, devices } from "@playwright/test";
import { pagesBase } from "./static-demo/pages-base.ts";

/**
 * Browser tests of the static demo exactly as GitHub Pages will serve it (repository path, folder redirects, 404 page).
 *   pnpm test:pages      (builds .build/pages first; E2E_BROWSER_CHANNEL=chrome uses the installed Chrome)
 * The Next.js app's tests stay in playwright.config.ts (tests/e2e).
 */
const PORT = Number(process.env.PAGES_PORT ?? 3220);
const BASE = pagesBase();
const CHANNEL = process.env.E2E_BROWSER_CHANNEL?.trim() || undefined;

export default defineConfig({
  testDir: "tests/pages",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // The HTML report goes under .build/ (ignored by git, Docker, Biome and the repository checks, like the site itself).
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: ".build/playwright-report-pages" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}${BASE}`,
    locale: "ja-JP",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node scripts/serve-pages.ts",
    url: `http://127.0.0.1:${PORT}${BASE}demo/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], ...(CHANNEL ? { channel: CHANNEL } : {}) } }],
});
