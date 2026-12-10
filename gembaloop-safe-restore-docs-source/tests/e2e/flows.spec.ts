import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Every file in tests/e2e/flows is one async function `(page, base, opts) => ({ steps, failures })`.
 * Keeping a flow as a plain page function lets the very same code run here (CI / local `pnpm test:e2e`)
 * and in any Playwright driver that can only execute a function against a page.
 * The server is started by playwright.config.ts with the synthetic sample-data profile (in-memory database).
 */
type Flow = (page: Page, base: string, opts?: Record<string, unknown>) => Promise<{ steps: string[]; failures: string[] }>;

function loadFlow(name: string): Flow {
  const src = readFileSync(fileURLToPath(new URL(`./flows/${name}.flow.js`, import.meta.url)), 'utf8');
  // The file is a single function expression (first-party test code, not user input).
  return new Function(`return (${src});`)() as Flow;
}

async function run(page: Page, baseURL: string | undefined, name: string, opts?: Record<string, unknown>): Promise<void> {
  const result = await loadFlow(name)(page, baseURL ?? 'http://localhost:3210', opts);
  await test.info().attach(`${name}-steps.txt`, { body: result.steps.join('\n'), contentType: 'text/plain' });
  expect(result.failures, result.failures.join('\n')).toEqual([]);
  expect(result.steps.length).toBeGreaterThan(0);
}

test.describe.configure({ mode: 'serial' });

test('server API: auth boundary, CSRF, inspection → corrective action → review, signage, provider, backup', async ({ page, baseURL }) => {
  await run(page, baseURL, 'app-loop');
});

test('offline: records are kept on the device as "not sent", resent once, and wiped on logout', async ({ page, baseURL }) => {
  await run(page, baseURL, 'offline');
});

test('service worker: no API response or photo in Cache Storage; offline shell opens; a draft survives and is shown again', async ({ page, baseURL }) => {
  await run(page, baseURL, 'sw-cache');
});

test('demo: the same loop and rules in the browser database, with no server API call', async ({ page, baseURL }) => {
  await run(page, baseURL, 'demo-loop');
});

test('visual + accessibility sweep: 4 viewports × 2 themes (overflow, touch targets, axe WCAG A/AA)', async ({ page, baseURL }) => {
  test.slow();
  await run(page, baseURL, 'visual-a11y', { shots: test.info().outputPath('screens') });
});

// Last of the data-changing flows: it replaces the whole database of the throw-away server.
test('scheduled check with measured values, then a real backup → restore through the UI', async ({ page, baseURL }) => {
  await run(page, baseURL, 'restore');
});

// The second server of playwright.config.ts is an empty installation; this test may run once per start of that server.
test('backup downloaded on one installation is restored into an empty one: stored photo bytes and zone permissions match', async ({ page, baseURL }) => {
  const { restoreTarget, restoreSetupCode } = test.info().config.metadata as { restoreTarget: string; restoreSetupCode: string };
  await run(page, baseURL, 'restore-new-install', { target: restoreTarget, setupCode: restoreSetupCode });
});

test('performance probe: first load, in-app navigation and operation latency stay within budget', async ({ page, baseURL }) => {
  await run(page, baseURL, 'perf');
});
