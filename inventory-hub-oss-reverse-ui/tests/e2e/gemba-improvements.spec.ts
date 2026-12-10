import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { apiCall, setupCode } from "./helpers.ts";

test("optional shared-location reader: hidden, explicit read, empty, revoked and unavailable", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Local test URL required");
  await page.goto("/setup");
  expect((await apiCall(page, "POST", "/setup", {
    setupCode: setupCode(), workspaceName: "Synthetic workshop", loginId: "synthetic-admin",
    displayName: "Synthetic admin", password: randomBytes(20).toString("hex"), locale: "ja",
  })).status).toBe(200);
  const created = await apiCall(page, "POST", "/masters/locations", { name: "架空の保管場所" });
  expect(created.status).toBe(200);
  const createdEntry = created.json?.entry as { id: string } | undefined;
  if (!createdEntry) throw new Error("Synthetic location was not created");
  const location = createdEntry.id;
  const panel = page.getByRole("heading", { name: "GembaLoop の共有改善（読み取り専用）" });
  const config = "**/api/v1/admin/gemba-improvements";
  const endpoint = config + "/" + location;
  async function openLocations() {
    await page.goto("/app/masters");
    await page.getByRole("tab", { name: "場所", exact: true }).click();
    await expect(page.getByRole("textbox", { name: /架空の保管場所/ })).toBeVisible();
  }

  const unconfigured = page.waitForResponse(config);
  await openLocations();
  expect(await (await unconfigured).json()).toEqual({ enabled: false });
  await expect(panel).toHaveCount(0);

  let mode: "available" | "empty" | "revoked" | "unavailable" | "disabled" = "available";
  let reads = 0;
  await page.route(config, (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(endpoint, (route) => {
    expect(route.request().method()).toBe("GET");
    reads++;
    return route.fulfill({
      json: {
        status: mode === "empty" ? "available" : mode,
        improvements: mode === "available" ? [{
          id: "synthetic-issue-1", title: "架空の改善タイトル", status: "review", dueDate: "2026-12-15",
          description: "画面に出さない架空の説明",
        }] : [],
        truncated: false,
      },
    });
  });
  await openLocations();
  await expect(panel).toBeVisible();
  await page.getByLabel("共有改善を見る保管場所").selectOption(location);
  expect(reads).toBe(0);
  const read = page.getByRole("button", { name: "共有改善を読み込む" });
  await read.click();
  await expect(page.getByText("架空の改善タイトル")).toBeVisible();
  await expect(page.getByText(/確認待ち.*2026-12-15/)).toBeVisible();
  await expect(page.getByText("画面に出さない架空の説明")).toHaveCount(0);
  mode = "empty";
  await read.click();
  await expect(page.getByText("この保管場所の共有改善はありません。")).toBeVisible();
  await expect(page.getByText("架空の改善タイトル")).toHaveCount(0);
  mode = "revoked";
  await read.click();
  await expect(page.getByText("連携の読み取り権限が無効です。棚卸しは続けられます。")).toBeVisible();
  mode = "unavailable";
  await read.click();
  await expect(page.getByText("GembaLoop から取得できません。棚卸しは続けられます。")).toBeVisible();
  mode = "disabled";
  await read.click();
  await expect(panel).toHaveCount(0);
  expect(reads).toBe(5);
  await page.goto("/demo/masters");
  await page.getByRole("tab", { name: "場所", exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(reads).toBe(5);
});
