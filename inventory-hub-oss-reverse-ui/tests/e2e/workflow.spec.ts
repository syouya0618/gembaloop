/**
 * The complete shared-mode workflow on a real (embedded) PostgreSQL database:
 * setup → invitations → CSV import → session → two concurrent clients → conflict →
 * duplicates → close → CSV/JSON export → history, plus the permission checks around it.
 * Steps depend on each other, so the file runs serially.
 */
import { expect, test } from "@playwright/test";
import { apiCall, login, PASSWORDS, readDownload, selectSession, setupCode } from "./helpers.ts";

test.describe.configure({ mode: "serial" });

const invites: Record<string, string> = {};
const SESSION = "2026年12月 棚卸し";

test("first-run setup cannot be claimed without the one-time code", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel("セットアップコード").fill("WRONG-00000");
  await page.getByLabel(/ワークスペース名/).fill("Workshop Demo");
  await page.getByLabel("ログインID").fill("owner");
  await page.getByLabel("あなたの表示名").fill("管理者 A");
  await page.locator('input[type="password"]').nth(0).fill(PASSWORDS.owner);
  await page.locator('input[type="password"]').nth(1).fill(PASSWORDS.owner);
  await page.getByRole("button", { name: "管理者を作成して始める" }).click();
  await expect(page.locator(".notice.danger")).toContainText("セットアップコードが違います");
  await page.getByLabel("セットアップコード").fill(setupCode().toLowerCase().replace("-", ""));
  await page.getByRole("button", { name: "管理者を作成して始める" }).click();
  await page.waitForURL("**/app/sessions?new=1");
  // Running setup again is refused (410) and /setup redirects to sign-in.
  const again = await apiCall(page, "POST", "/setup", {
    setupCode: setupCode(),
    workspaceName: "x",
    loginId: "intruder",
    displayName: "x",
    password: "intruder password",
    locale: "ja",
  });
  expect(again.status).toBe(410);
});

test("admin imports items from CSV with a preview and creates a session", async ({ browser }) => {
  const { ctx, page } = await login(browser, "owner", PASSWORDS.owner);
  await page.goto("/app/masters");
  await page.getByRole("tab", { name: "CSV取り込み" }).click();
  const csv =
    "品番,品名,単位,区分,場所,バーコード\nA-1024,マウントブラケット,個,完成品,A-01,2012345678903\nB-0720,六角ボルト M8,個,貯蔵品,B-01,\nM-0092,鋼板 1.6mm,枚,材料,C-03,\nP-2108,スペーサー M6,個,貯蔵品,B-03,\n,品番なし,個,貯蔵品,B-03,\n";
  await page.getByTestId("import-file").setInputFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from(`\uFEFF${csv}`) });
  await page.getByRole("button", { name: "プレビュー" }).click();
  await expect(page.getByTestId("import-summary")).toHaveText("追加 4 · 更新 0 · スキップ 0 · エラー 1");
  await expect(page.getByRole("button", { name: "取り込む" })).toBeDisabled();
  await page.getByLabel("正しい行だけ取り込み、エラー行は取り込まない").check();
  await page.getByRole("button", { name: "プレビュー" }).click();
  await page.getByRole("button", { name: "取り込む" }).click();
  await expect(page.getByText("取り込みました: 追加 4 / 更新 0 / スキップ 1")).toBeVisible();

  await page.goto("/app/sessions");
  await page.getByRole("button", { name: "新規棚卸し回" }).click();
  await page.getByLabel("棚卸し回名").fill(SESSION);
  await page.getByLabel("締切日").fill("2026-12-04");
  await page.getByRole("dialog").getByRole("button", { name: "保存する" }).click();
  await expect(page.getByTestId("current-session")).toContainText("明細 4 件 / 入力済み 0 件");

  for (const [loginId, role] of [
    ["worker1", "作業者"],
    ["worker2", "作業者"],
    ["viewer1", "閲覧者"],
  ] as const) {
    await page.goto("/app/users");
    await page.getByRole("button", { name: "利用者を招待" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("ログインID").fill(loginId);
    await dialog.getByLabel("役割").selectOption({ label: role });
    await dialog.getByRole("button", { name: "利用者を招待" }).click();
    invites[loginId] = await page.getByRole("dialog").getByLabel("招待リンク").inputValue();
    await page.getByRole("dialog").getByRole("button", { name: "閉じる" }).first().click();
  }
  await ctx.close();
});

test("invitations work once and remove the token from the address bar", async ({ browser }) => {
  for (const [loginId, link] of Object.entries(invites)) {
    const ctx = await browser.newContext({ locale: "ja-JP" });
    const page = await ctx.newPage();
    await page.goto(link);
    await expect(page.getByLabel("あなたの表示名")).toBeVisible();
    expect(page.url()).not.toContain("#");
    await page.getByLabel("あなたの表示名").fill(loginId === "viewer1" ? "閲覧者 V" : `作業者 ${loginId.slice(-1)}`);
    await page.locator('input[type="password"]').nth(0).fill(PASSWORDS.member);
    await page.locator('input[type="password"]').nth(1).fill(PASSWORDS.member);
    await page.getByRole("button", { name: "アカウントを作成" }).click();
    await page.waitForURL("**/app");
    const again = await ctx.newPage();
    await again.goto(link);
    await expect(again.getByText("このリンクは無効か期限切れです")).toBeVisible();
    await ctx.close();
  }
});

test("two workers edit the same line: the later save gets a conflict, never a silent overwrite", async ({ browser }) => {
  const w1 = await login(browser, "worker1", PASSWORDS.member, { width: 1180, height: 820 });
  const w2 = await login(browser, "worker2", PASSWORDS.member, { width: 820, height: 1180 });
  for (const w of [w1, w2]) {
    await w.page.goto("/app/count");
    await w.page.locator('[data-testid="line-row"][data-sku="B-0720"]').first().getByRole("button").click();
    await expect(w.page.getByTestId("entry-dialog")).toBeVisible();
  }
  await w1.page.getByTestId("entry-dialog").getByPlaceholder("未入力").fill("120");
  await w1.page.getByTestId("entry-dialog").getByRole("button", { name: "保存する" }).click();
  await expect(w1.page.getByTestId("entry-dialog")).toBeHidden();
  await w2.page.getByTestId("entry-dialog").getByPlaceholder("未入力").fill("80");
  await w2.page.getByTestId("entry-dialog").getByRole("button", { name: "保存する" }).click();
  await expect(w2.page.getByText("他の人が先にこの明細を更新しました")).toBeVisible();
  await expect(w2.page.locator(".conflict dl")).toContainText("120");
  await w2.page.getByRole("button", { name: "最新の内容を読み込む" }).click();
  await expect(w2.page.getByTestId("entry-dialog").getByPlaceholder("未入力")).toHaveValue("120");
  await w2.page.getByTestId("entry-dialog").getByRole("button", { name: "閉じる" }).last().click();
  // The other screen picks up the change by polling.
  await expect(w2.page.locator('[data-testid="line-row"][data-sku="B-0720"] .qty').first()).toHaveText("120", { timeout: 15_000 });

  // Offline: nothing is saved and the user is told; the retry (and a double click) creates exactly one line.
  await w1.page.getByRole("button", { name: "新規入力" }).click();
  const dialog = w1.page.getByTestId("entry-dialog");
  await dialog.getByLabel("品番").fill("A-1024");
  await dialog.getByLabel("品名").fill("マウントブラケット");
  await dialog.getByLabel("場所").selectOption("A-01");
  await dialog.getByPlaceholder("未入力").fill("32");
  await w1.ctx.setOffline(true);
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(dialog.locator(".notice.danger")).toContainText(/オフライン|接続できません/);
  await w1.ctx.setOffline(false);
  await dialog.getByRole("button", { name: "保存する" }).dblclick();
  await expect(w1.page.getByText(/同じ品番が他に/).first()).toBeVisible();
  const sessions = await apiCall(w1.page, "GET", "/sessions");
  const sessionId = ((sessions.json?.sessions ?? []) as { id: string; name: string }[]).find((s) => s.name === SESSION)?.id;
  const lines = await apiCall(w1.page, "GET", `/sessions/${sessionId}/lines?q=A-1024&pageSize=50`);
  expect(((lines.json?.items ?? []) as unknown[]).length).toBe(2);

  // Duplicate review
  await w1.page.goto("/app/duplicates");
  const group = w1.page.getByTestId("duplicate-group").first();
  await expect(group).toBeVisible();
  await group.getByLabel("確認メモ（任意）").fill("A-01 に2箇所で保管");
  await group.getByRole("button", { name: "確認済みにする" }).click();
  await expect(w1.page.getByText("確認済みにしました")).toBeVisible();
  await w1.ctx.close();
  await w2.ctx.close();
});

test("viewers cannot write, neither in the UI nor through the API", async ({ browser }) => {
  const v = await login(browser, "viewer1", PASSWORDS.member, { width: 430, height: 932 });
  await v.page.goto("/app/count");
  await expect(v.page.getByTestId("result-count")).toContainText("件");
  await expect(v.page.getByText("閲覧者は入力できません。")).toBeVisible();
  await expect(v.page.getByRole("button", { name: "新規入力" })).toHaveCount(0);
  const sessions = await apiCall(v.page, "GET", "/sessions");
  const sessionId = ((sessions.json?.sessions ?? []) as { id: string }[])[0]?.id;
  const create = await apiCall(v.page, "POST", `/sessions/${sessionId}/lines`, {
    sku: "X",
    name: "X",
    unit: "個",
    quantity: 1,
    clientRequestId: "6f2d1d0e-6f8a-4c1e-9f41-2b6f1d1c2a10",
    extra: {},
  });
  expect(create.status).toBe(403);
  expect((await apiCall(v.page, "POST", `/sessions/${sessionId}/close`, { expectedVersion: 1, acknowledgePending: true })).status).toBe(
    403,
  );
  expect((await apiCall(v.page, "GET", "/users")).status).toBe(403);
  expect((await apiCall(v.page, "GET", "/audit")).status).toBe(403);
  await v.ctx.close();
});

test("close, final export, identical re-download, and the exported lock", async ({ browser }) => {
  const a = await login(browser, "owner", PASSWORDS.owner);
  const w = await login(browser, "worker1", PASSWORDS.member);
  await a.page.goto("/app/sessions");
  await a.page.getByRole("button", { name: "締了する" }).click();
  const dialog = a.page.getByRole("dialog");
  await expect(dialog.getByText(/未入力の明細が/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "締了する" })).toBeDisabled();
  await dialog.getByLabel("未入力のまま締了することを確認しました").check();
  await dialog.getByRole("button", { name: "締了する" }).click();
  await expect(a.page.getByText("棚卸し回を締了しました")).toBeVisible();

  await w.page.goto("/app/count");
  await expect(w.page.getByText(/締了済みです/)).toBeVisible();
  const sessions = await apiCall(w.page, "GET", "/sessions");
  const session = ((sessions.json?.sessions ?? []) as { id: string; name: string }[]).find((s) => s.name === SESSION);
  const lines = await apiCall(w.page, "GET", `/sessions/${session?.id}/lines?pageSize=10`);
  const line = ((lines.json?.items ?? []) as { id: string; version: number }[])[0];
  const workerEdit = await apiCall(w.page, "POST", `/lines/${line?.id}/quantity`, { quantity: 1, expectedVersion: line?.version });
  expect(workerEdit.status).toBe(409);

  await a.page.getByRole("button", { name: "確定出力" }).click();
  await a.page.getByRole("dialog").getByRole("button", { name: "確定出力" }).click();
  await expect(a.page.getByText("確定出力を作成しました")).toBeVisible();
  const row = a.page.getByTestId("export-row").first();
  const csv = await readDownload(a.page, () => row.getByRole("button", { name: /CSV（Excel向け/ }).click());
  expect([...csv.body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = csv.body.toString("utf8");
  expect(text).toContain("品番,品名,区分,場所,数量,単位,状態");
  expect(text).toMatch(/M-0092,鋼板 1\.6mm,材料,C-03,,枚,未入力/);
  const json1 = await readDownload(a.page, () => row.getByRole("button", { name: "JSON" }).click());
  const json2 = await readDownload(a.page, () => row.getByRole("button", { name: "JSON" }).click());
  expect(json1.body.equals(json2.body)).toBe(true);
  expect(JSON.parse(json1.body.toString("utf8"))).toMatchObject({ format: "inventory-hub.count-export", schemaVersion: 1 });

  const current = (await apiCall(a.page, "GET", `/sessions/${session?.id}`)).json?.session as { version: number; status: string };
  expect(current.status).toBe("exported");
  expect((await apiCall(a.page, "POST", `/sessions/${session?.id}/reopen`, { expectedVersion: current.version })).status).toBe(409);
  expect((await apiCall(a.page, "POST", `/lines/${line?.id}/quantity`, { quantity: 9, expectedVersion: line?.version })).status).toBe(409);

  await a.page.goto("/app/audit");
  await a.page.getByRole("button", { name: "整合性を確認" }).click();
  await expect(a.page.getByTestId("audit-verification")).toContainText("改ざんは検出されませんでした");
  await a.ctx.close();
  await w.ctx.close();
});

test("soft delete with typed confirmation and restore", async ({ browser }) => {
  const a = await login(browser, "owner", PASSWORDS.owner);
  await a.page.goto("/app/sessions");
  await a.page.getByRole("button", { name: "新規棚卸し回" }).click();
  await a.page.getByLabel("棚卸し回名").fill("テスト用の回");
  await a.page.getByLabel("品目マスタの有効な品目を入力対象として準備する").uncheck();
  await a.page.getByRole("dialog").getByRole("button", { name: "保存する" }).click();
  await expect(a.page.getByText("棚卸し回を作成しました")).toBeVisible();
  await selectSession(a.page, "テスト用の回");
  await a.page.getByRole("button", { name: /削除: テスト用の回/ }).click();
  const dialog = a.page.getByRole("dialog");
  await dialog.getByLabel(/確認のため棚卸し回名/).fill("テスト用");
  await dialog.getByLabel("削除の理由").fill("作成ミス");
  await expect(dialog.getByRole("button", { name: "削除" })).toBeDisabled();
  await dialog.getByLabel(/確認のため棚卸し回名/).fill("テスト用の回");
  await dialog.getByRole("button", { name: "削除" }).click();
  await expect(a.page.getByText("削除済みの棚卸し回")).toBeVisible();
  await a.page.getByRole("button", { name: "復元" }).first().click();
  await expect(a.page.getByText("棚卸し回を復元しました")).toBeVisible();
  await a.ctx.close();
});
