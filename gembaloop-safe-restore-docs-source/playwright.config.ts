import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.GL_E2E_PORT ?? 3210);
const BASE = `http://localhost:${PORT}`;
/** A second, EMPTY installation: the target of the restore-into-a-new-installation flow. Another host name, so no cookie is shared. */
const RESTORE_PORT = Number(process.env.GL_E2E_RESTORE_PORT ?? 3211);
const RESTORE_BASE = `http://127.0.0.1:${RESTORE_PORT}`;
/** First-run setup code of that throw-away installation. Not a secret: it protects nothing but an empty test server. */
const RESTORE_SETUP_CODE = 'E2E-SETUP-0001';

/**
 * End-to-end tests run against a production build with the synthetic sample-data profile:
 * embedded in-memory database, sample logins, mock Inventory Hub peer (contract fixtures). No real data, no network.
 * Run `pnpm build` first; `pnpm test:e2e` then starts the servers itself.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'flows', testMatch: 'flows.spec.ts', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'visual', testMatch: 'visual.spec.ts', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  metadata: { restoreTarget: RESTORE_BASE, restoreSetupCode: RESTORE_SETUP_CODE },
  webServer: [
    {
      command: `pnpm exec next start -p ${PORT}`,
      url: `${BASE}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { GL_DB: 'pglite', GL_PGLITE_MEMORY: '1', GL_SEED_SAMPLE: '1', GL_PUBLIC_ORIGIN: BASE, GL_DATA_DIR: '.build/e2e-data' },
    },
    {
      // no sample data, its own database and its own photo folder (default file store): starts at the first-run setup
      command: `pnpm exec next start -H 127.0.0.1 -p ${RESTORE_PORT}`,
      url: `${RESTORE_BASE}/api/v1/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { GL_DB: 'pglite', GL_PGLITE_MEMORY: '1', GL_SETUP_CODE: RESTORE_SETUP_CODE, GL_PUBLIC_ORIGIN: RESTORE_BASE, GL_DATA_DIR: '.build/e2e-data-restore-target' },
    },
  ],
});
