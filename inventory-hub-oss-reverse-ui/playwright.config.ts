import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the production build on a fresh embedded database.
 *   pnpm test:e2e        (builds first)
 *   E2E_BROWSER_CHANNEL=chrome pnpm test:e2e
 *                        (uses the installed Google Chrome instead of downloading Playwright's Chromium;
 *                         Playwright starts it with a fresh temporary profile, never your own)
 * The workflow spec is stateful and ordered, so tests run in one worker.
 */
const PORT = Number(process.env.E2E_PORT ?? 3210);
const CHANNEL = process.env.E2E_BROWSER_CHANNEL?.trim() || undefined;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "ja-JP",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node scripts/e2e-server.ts",
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    // SIGTERM (not the default SIGKILL) lets scripts/e2e-server.ts delete its temporary database on exit.
    gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], ...(CHANNEL ? { channel: CHANNEL } : {}) } }],
});
