import { expect, test } from '@playwright/test';

/**
 * Pixel regression for the screens that carry the visual design (project "visual").
 * Baselines live next to this file (`visual.spec.ts-snapshots/`). They are created on the machine / CI image
 * that will keep running them:  pnpm test:visual --update-snapshots   — then reviewed and committed.
 * Dates and "today" markers change every day, so date-bearing regions are masked.
 */
const SCREENS: [name: string, path: string][] = [
  ['home', ''],
  ['improvements-board', '/improvements'],
  ['floor-map', '/map'],
  ['rota', '/schedule'],
];

for (const theme of ['dark', 'light'] as const) {
  for (const [name, path] of SCREENS) {
    test(`${name} (${theme})`, async ({ page }) => {
      await page.addInitScript((t) => {
        localStorage.setItem('gl.theme', t);
        localStorage.setItem('gl.locale', 'ja');
      }, theme);
      await page.goto(`/demo${path}`);
      await page.locator('main h1').first().waitFor({ timeout: 30_000 });
      await page.waitForFunction(() => document.querySelectorAll('main .skeleton').length === 0);
      await expect(page).toHaveScreenshot(`${name}-${theme}.png`, {
        fullPage: true,
        maxDiffPixelRatio: 0.01,
        animations: 'disabled',
        mask: [page.locator('header p'), page.locator('main h1 + p'), page.locator('table thead'), page.locator('.tabular-nums')],
      });
    });
  }
}
