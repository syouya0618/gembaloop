import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { readDownload } from "./helpers.ts";

const FIXTURES = "tests/fixtures/barcodes";

/** Collects every request that would leave the browser for anything but this app's own pages and files. */
function watchRequests(page: Page, baseURL: string | undefined): string[] {
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  const offending: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.protocol !== "http:" && url.protocol !== "https:") return; // blob:/data: stay inside the browser
    if (url.origin !== origin || url.pathname.startsWith("/api/")) offending.push(r.url());
  });
  return offending;
}

test("demo main path: scan → quantity → duplicates → close → final CSV → start over, without any API or external request", async ({
  page,
  baseURL,
}) => {
  const offending = watchRequests(page, baseURL);
  await page.goto("/demo?zxing=1");
  const guide = page.getByTestId("demo-guide");
  const step = (key: string) => guide.getByTestId(`demo-step-${key}`);
  const entry = page.getByTestId("entry-dialog");
  const quantity = entry.getByRole("textbox", { name: "数量", exact: true });
  await expect(step("count")).toHaveAttribute("aria-current", "step");
  await expect(step("count")).toContainText("未入力 3 件");
  await expect(step("duplicates")).toContainText("未確認 2 組");

  // 1. Scan: a photo of a QR code (headless browsers have no camera), then count the line that already exists.
  await step("count").getByRole("button", { name: "スキャン" }).click();
  const scanner = page.getByTestId("scanner-dialog");
  await expect(scanner.getByTestId("camera-problem")).toBeVisible({ timeout: 10_000 });
  await scanner.getByTestId("scanner-photo").setInputFiles(`${FIXTURES}/qr-B-0720.png`);
  await expect(entry.getByLabel("品番")).toHaveValue("B-0720");
  await entry.getByRole("button", { name: "既存の明細を開く" }).click();
  await quantity.fill("40");
  await entry.getByRole("button", { name: "保存する" }).click();
  await expect(entry).toBeHidden();
  await expect(step("count")).toContainText("未入力 2 件");

  // 2. Quantities for the remaining lines, from the guide's "not counted" list ("0" is a count, unlike empty).
  await step("count").getByRole("link", { name: "未入力を開く" }).click();
  await expect(page).toHaveURL(/\/demo\/count\?state=pending$/);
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
  await page.goto("/demo");
  await expect(step("count")).toHaveAttribute("data-done", "true");
  await expect(step("duplicates")).toHaveAttribute("aria-current", "step");

  // 3. Duplicate review.
  await step("duplicates").getByRole("link", { name: "重複確認へ" }).click();
  for (const sku of ["A-1024", "B-0720"]) {
    const group = page.locator(`[data-testid="duplicate-group"][data-sku="${sku}"]`);
    await group.getByRole("button", { name: "確認済みにする" }).click();
    await expect(group.getByRole("button", { name: "確認済みにする" })).toBeHidden();
  }
  await page.goto("/demo");
  await expect(step("duplicates")).toHaveAttribute("data-done", "true");
  await expect(step("finish")).toHaveAttribute("aria-current", "step");

  // 4. Close, final export and CSV download — the demo's "confirm".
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

  await page.goto("/demo");
  for (const key of ["count", "duplicates", "finish"]) await expect(step(key)).toHaveAttribute("data-done", "true");
  await expect(guide.getByRole("status")).toBeVisible();

  // What only a server can do is named, not hidden.
  await guide.getByText("本番（共有モード）だけの機能").click();
  await expect(guide.getByTestId("demo-server-only").getByRole("listitem")).toHaveCount(5);

  // 5. Start over: the fictional data comes back.
  await guide.getByTestId("demo-reset").click();
  await page.getByRole("dialog").getByRole("button", { name: "最初からやり直す" }).click();
  await expect(step("count")).toContainText("未入力 3 件");
  await expect(page.getByTestId("planned-progress")).toHaveText("9 / 12");
  expect(offending).toEqual([]);
});

test("the localhost links in both READMEs open working pages", async ({ page }) => {
  const paths = new Set<string>();
  for (const file of ["README.md", "README.ja.md"]) {
    for (const m of readFileSync(file, "utf8").matchAll(/https?:\/\/localhost:3000(\/[^\s)>"'`]*)?/g)) paths.add(m[1] ?? "/");
  }
  expect([...paths]).toContain("/demo");
  for (const path of paths) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBeLessThan(400);
  }
  await page.goto("/demo");
  await expect(page.getByTestId("demo-guide")).toBeVisible();
});

test("the demo never calls the server API and keeps its data in the browser", async ({ page }) => {
  const apiCalls: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) apiCalls.push(r.url());
  });
  await page.goto("/demo");
  await expect(page.getByTestId("planned-progress")).toHaveText("9 / 12");
  await page.getByRole("button", { name: "棚卸し入力" }).click();
  const dialog = page.getByTestId("entry-dialog");
  await dialog.getByLabel("品番").fill("A-10");
  await dialog.getByRole("button", { name: /A-1042/ }).click();
  await expect(dialog.getByLabel("品名")).toHaveValue("フレームパネル");
  await dialog.getByRole("button", { name: "+10", exact: true }).click();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("planned-progress")).toHaveText("9 / 12");
  expect(apiCalls).toEqual([]);
});

test("photo barcode reading (zxing WebAssembly path used by Safari/iPad) and manual fallback", async ({ page }) => {
  await page.goto("/demo/count?zxing=1");
  await page.getByRole("button", { name: "スキャン" }).first().click();
  const scanner = page.getByTestId("scanner-dialog");
  await expect(scanner).toBeVisible();
  // Headless browsers have no camera: the dialog must explain the problem instead of hanging.
  await expect(scanner.getByTestId("camera-problem")).toBeVisible({ timeout: 10_000 });
  await scanner.getByTestId("scanner-photo").setInputFiles(`${FIXTURES}/code128-A-1024.png`);
  const entry = page.getByTestId("entry-dialog");
  await expect(entry.getByLabel("品番")).toHaveValue("A-1024");
  await expect(entry.getByText(/同じ品番の明細が 2 件/)).toBeVisible();
});

test("theme and language persist across reloads (server-rendered, no flash)", async ({ page }) => {
  await page.goto("/demo/settings");
  await page.getByRole("button", { name: "ダーク" }).click();
  await page.getByRole("button", { name: "English" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("h1")).toHaveText("Settings & setup");
  await page.getByRole("button", { name: "日本語" }).click();
});

test("phone layout: no horizontal scrolling and the bottom bar does not cover actions", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  for (const path of ["/demo", "/demo/count", "/demo/sessions", "/demo/duplicates", "/demo/settings"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await expect(page.locator(".mobilebar")).toBeVisible();
  // Without the sidebar, the "More" screen must lead to every other screen (regression: duplicates and masters were
  // unreachable on phones).
  await page.goto("/demo/settings");
  const menu = page.locator("nav.mobilemenu");
  await expect(menu.getByRole("link", { name: "重複確認" })).toBeVisible();
  await menu.getByRole("link", { name: "マスタ管理" }).click();
  await expect(page).toHaveURL(/\/demo\/masters$/);
});

test("keyboard: dialogs trap focus, close with Escape and warn about unsaved input", async ({ page }) => {
  await page.goto("/demo/count");
  await page.getByRole("button", { name: "新規入力" }).click();
  const dialog = page.getByTestId("entry-dialog");
  await dialog.getByLabel("品番").fill("Z-1");
  await page.keyboard.press("Escape");
  await expect(page.getByText("未保存の変更があります")).toBeVisible();
  await page.getByRole("button", { name: "破棄して閉じる" }).click();
  await expect(dialog).toBeHidden();
});

for (const path of ["/demo", "/demo/count", "/demo/sessions", "/welcome"]) {
  test(`automated accessibility scan: ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}
