import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { readDownload } from "../e2e/helpers.ts";

/**
 * The static demo as GitHub Pages serves it (scripts/serve-pages.ts emulates Pages under the repository path).
 * Same screens and demo data port as /demo in the Next.js app; these tests prove they work without a server or network.
 * Paths are relative ("demo/…") because the base URL ends with the repository path.
 */
const FIXTURES = "tests/fixtures/barcodes";

function basePath(baseURL: string | undefined): string {
  return new URL(baseURL ?? "http://127.0.0.1/").pathname;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Collects every request that leaves the site: another host, a path outside the repository path (a missing base path,
 * e.g. "/vendor/…" or "/demo"), or anything under /api/. blob: and data: stay inside the browser.
 */
function watchRequests(page: Page, baseURL: string | undefined): string[] {
  const site = new URL(baseURL ?? "http://127.0.0.1/");
  const offending: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    if (url.origin !== site.origin || !url.pathname.startsWith(site.pathname) || url.pathname.includes("/api/")) {
      offending.push(r.url());
    }
  });
  return offending;
}

/**
 * Every GitHub Pages site of one account shares one origin (<account>.github.io), hence one localStorage. These keys
 * stand for another site's data: resetting the demo must leave them alone.
 */
const OTHER_SITE = { "another-pages-site:state": '{"kept":true}', "another-pages-site:theme": "dark" };

async function storeOtherSiteData(page: Page) {
  await page.evaluate((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
  }, OTHER_SITE);
}

async function otherSiteData(page: Page) {
  return page.evaluate((keys) => Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)])), Object.keys(OTHER_SITE));
}

test("static demo main path: scan → quantity → duplicates → close → final CSV → start over, under the Pages path", async ({
  page,
  baseURL,
}) => {
  const base = basePath(baseURL);
  const offending = watchRequests(page, baseURL);
  // ?zxing=1 forces the WebAssembly reader (the Safari/iPad path), which loads vendor/zxing/ under the Pages path.
  const wasm = page.waitForResponse((r) => new URL(r.url()).pathname === `${base}vendor/zxing/zxing_reader.wasm`);
  await page.goto("demo/?zxing=1");
  await storeOtherSiteData(page);
  const guide = page.getByTestId("demo-guide");
  const step = (key: string) => guide.getByTestId(`demo-step-${key}`);
  const entry = page.getByTestId("entry-dialog");
  const quantity = entry.getByRole("textbox", { name: "数量", exact: true });
  await expect(step("count")).toHaveAttribute("aria-current", "step");
  await expect(step("count")).toContainText("未入力 3 件");
  await expect(step("duplicates")).toContainText("未確認 2 組");

  // 1. Scan a photo of a QR code (headless browsers have no camera), then count the line that already exists.
  await step("count").getByRole("button", { name: "スキャン" }).click();
  const scanner = page.getByTestId("scanner-dialog");
  await expect(scanner.getByTestId("camera-problem")).toBeVisible({ timeout: 10_000 });
  await scanner.getByTestId("scanner-photo").setInputFiles(`${FIXTURES}/qr-B-0720.png`);
  await expect(entry.getByLabel("品番")).toHaveValue("B-0720");
  expect((await wasm).status()).toBe(200); // fetched with the repository path, not from the site root or a CDN
  await entry.getByRole("button", { name: "既存の明細を開く" }).click();
  await quantity.fill("40");
  await entry.getByRole("button", { name: "保存する" }).click();
  await expect(entry).toBeHidden();
  await expect(step("count")).toContainText("未入力 2 件");

  // 2. Quantities for the remaining lines ("0" is a count, unlike empty).
  await step("count").getByRole("link", { name: "未入力を開く" }).click();
  await expect(page).toHaveURL(new RegExp(`${escapeRegExp(base)}demo/count\\?state=pending$`));
  for (const [sku, value] of [
    ["B-0720", "12"],
    ["M-0090", "0"],
  ] as const) {
    await page
      .locator(`[data-testid="line-row"][data-sku="${sku}"]`)
      .first()
      .getByRole("button", { name: /^編集:/ })
      .click();
    await quantity.fill(value);
    await entry.getByRole("button", { name: "保存する" }).click();
    await expect(entry).toBeHidden();
  }
  await page.goto("demo/");
  await expect(step("count")).toHaveAttribute("data-done", "true");
  await expect(step("duplicates")).toHaveAttribute("aria-current", "step");

  // 3. Duplicate review.
  await step("duplicates").getByRole("link", { name: "重複確認へ" }).click();
  await expect(page).toHaveURL(new RegExp(`${escapeRegExp(base)}demo/duplicates$`));
  for (const sku of ["A-1024", "B-0720"]) {
    const group = page.locator(`[data-testid="duplicate-group"][data-sku="${sku}"]`);
    await group.getByRole("button", { name: "確認済みにする" }).click();
    await expect(group.getByRole("button", { name: "確認済みにする" })).toBeHidden();
  }
  await page.goto("demo/");
  await expect(step("duplicates")).toHaveAttribute("data-done", "true");
  await expect(step("finish")).toHaveAttribute("aria-current", "step");

  // 4. Close, final export and CSV download.
  await step("finish").getByRole("link", { name: "棚卸し回へ" }).click();
  await page.getByTestId("current-session").getByRole("button", { name: "締了する" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "締了する" }).click();
  await expect(page.getByText("棚卸し回を締了しました")).toBeVisible();
  await page.getByRole("button", { name: "確定出力" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "確定出力" }).click();
  await expect(page.getByText("確定出力を作成しました")).toBeVisible();
  const csv = await readDownload(page, () =>
    page
      .getByTestId("export-row")
      .first()
      .getByRole("button", { name: /CSV（Excel向け/ })
      .click(),
  );
  expect(csv.name).toMatch(/\.csv$/);
  const text = csv.body.toString("utf8");
  for (const sku of ["A-1024", "B-0720", "M-0090"]) expect(text).toContain(sku);

  await page.goto("demo/");
  for (const key of ["count", "duplicates", "finish"]) await expect(step(key)).toHaveAttribute("data-done", "true");
  await guide.getByText("本番（共有モード）だけの機能").click();
  await expect(guide.getByTestId("demo-server-only").getByRole("listitem")).toHaveCount(5);

  // 5. Start over from the guide: the page reloads at the demo under the Pages path and the fictional data is back.
  await guide.getByTestId("demo-reset").click();
  await page.getByRole("dialog").getByRole("button", { name: "最初からやり直す" }).click();
  await expect(page).toHaveURL(new RegExp(`${escapeRegExp(base)}demo/?$`));
  await expect(step("count")).toContainText("未入力 3 件");
  await expect(page.getByTestId("planned-progress")).toHaveText("9 / 12");
  expect(await otherSiteData(page)).toEqual(OTHER_SITE);
  expect(offending).toEqual([]);
});

/** Counts the not-yet-counted line M-0090 as 0 on the "not counted" list (the guide then shows 2 instead of 3). */
async function countM0090(page: Page) {
  const entry = page.getByTestId("entry-dialog");
  await page
    .locator('[data-testid="line-row"][data-sku="M-0090"]')
    .first()
    .getByRole("button", { name: /^編集:/ })
    .click();
  await entry.getByRole("textbox", { name: "数量", exact: true }).fill("0");
  await entry.getByRole("button", { name: "保存する" }).click();
  await expect(entry).toBeHidden();
}

test("settings: the demo link and 'reset demo' stay under the Pages path", async ({ page, baseURL }) => {
  const base = basePath(baseURL);
  const offending = watchRequests(page, baseURL);
  const pending = page.getByTestId("demo-guide").getByTestId("demo-step-count");
  await page.goto("demo/count/?state=pending");
  await storeOtherSiteData(page);
  await countM0090(page);
  await page.goto("demo/");
  await expect(pending).toContainText("未入力 2 件");

  await page.goto("demo/settings/");
  await expect(page.getByRole("link", { name: "体験する" })).toHaveAttribute("href", `${base}demo`);
  await page.getByRole("button", { name: "デモを初期化" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "デモを初期化" }).click();
  await expect(page).toHaveURL(new RegExp(`${escapeRegExp(base)}demo/?$`));
  await expect(pending).toContainText("未入力 3 件");
  await expect(page.getByTestId("planned-progress")).toHaveText("9 / 12");
  expect(await otherSiteData(page)).toEqual(OTHER_SITE);
  expect(offending).toEqual([]);
});

test("every screen of the app has its own page: reloads and deep links answer 200", async ({ page, baseURL }) => {
  const base = basePath(baseURL);
  const root = await page.goto("");
  expect(root?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`${escapeRegExp(base)}demo/$`)); // index.html forwards to the demo
  await expect(page.getByTestId("demo-guide")).toBeVisible();

  // A second screen reached through the app's own link (no page load), then reloaded: same screen, data still there.
  await page.locator("nav").getByRole("link", { name: "棚卸し入力" }).first().click();
  await expect(page).toHaveURL(new RegExp(`${escapeRegExp(base)}demo/count$`));
  const reloaded = await page.reload();
  expect(reloaded?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`${escapeRegExp(base)}demo/count/?$`));
  await expect(page.locator(`a[href="${base}demo/count"][aria-current="page"]`).first()).toBeAttached();
  await expect(page.locator('[data-testid="line-row"][data-sku="M-0090"]').first()).toBeVisible();

  // Collect the app's own navigation targets (sidebar, phone menu and bottom bar), so a new screen without a page fails.
  await page.goto("demo/settings/");
  const hrefs = await page
    .locator(`a[href^="${base}demo"]`)
    .evaluateAll((links) => [...new Set(links.map((a) => new URL((a as HTMLAnchorElement).href).pathname))]);
  expect(hrefs.length).toBeGreaterThanOrEqual(6);
  for (const href of hrefs) {
    const response = await page.goto(href);
    expect(response?.status(), href).toBe(200);
    // The app must show that screen (its navigation link is current), not fall back to the dashboard.
    await expect(page.locator(`a[href="${href}"][aria-current="page"]`).first(), href).toBeAttached();
  }
  const missing = await page.goto("demo/no-such-screen/");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("link", { name: /デモを開く/ })).toHaveAttribute("href", `${base}demo/`);
});

test("works without a network once loaded: counting offline keeps the data in the browser", async ({ page, context }) => {
  const pending = page.getByTestId("demo-guide").getByTestId("demo-step-count");
  await page.goto("demo/count/?state=pending");
  await expect(page.locator('[data-testid="line-row"][data-sku="M-0090"]').first()).toBeVisible();
  await context.setOffline(true);
  await countM0090(page);
  // Back to the dashboard through the app's own link (no page load), still offline.
  await page.locator("nav").getByRole("link", { name: "ダッシュボード" }).first().click();
  await expect(pending).toContainText("未入力 2 件");
  await context.setOffline(false);
  await page.reload();
  await expect(pending).toContainText("未入力 2 件");
});

test("the page forbids network access to other hosts (Content-Security-Policy) and passes the accessibility scan", async ({ page }) => {
  await page.goto("demo/");
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toContain("default-src 'self'");
  await expect(page.getByTestId("demo-guide")).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
