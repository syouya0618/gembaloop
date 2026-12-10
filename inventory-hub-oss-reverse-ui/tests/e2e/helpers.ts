import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, type BrowserContext, expect, type Page } from "@playwright/test";

export const PASSWORDS = { owner: "correct horse battery", member: "worker pass 123" } as const;

export function setupCode(): string {
  return readFileSync(resolve(".local/e2e/setup-code.txt"), "utf8").trim();
}

export async function login(browser: Browser, loginId: string, password: string, viewport = { width: 1440, height: 1000 }) {
  const ctx: BrowserContext = await browser.newContext({ viewport, locale: "ja-JP", acceptDownloads: true });
  const page: Page = await ctx.newPage();
  await page.goto("/login");
  await page.getByLabel("ログインID").fill(loginId);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
  await page.waitForURL("**/app");
  return { ctx, page };
}

export async function selectSession(page: Page, name: string) {
  await page.goto("/app/sessions");
  const row = page.getByTestId("session-row").filter({ hasText: name });
  await expect(row).toBeVisible();
  const button = row.getByRole("button", { name: "この回を選択" });
  if (await button.count()) await button.click();
}

export async function readDownload(page: Page, click: () => Promise<void>): Promise<{ name: string; body: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), body: Buffer.concat(chunks) };
}

/** Calls the JSON API from inside a signed-in page (same cookies and CSRF origin as the UI). */
export function apiCall(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ([m, p, b]) => {
      const r = await fetch(`/api/v1${p}`, {
        method: m as string,
        headers: b === undefined ? {} : { "Content-Type": "application/json" },
        body: b === undefined ? undefined : JSON.stringify(b),
      });
      return { status: r.status, json: (await r.json().catch(() => null)) as Record<string, unknown> | null };
    },
    [method, path, body] as const,
  );
}
