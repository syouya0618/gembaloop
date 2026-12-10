import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import manifest from "../../static-demo/licenses/barcode-reader.json" with { type: "json" };

test("barcode notices and original texts resolve under the Pages base", async ({ page, request, baseURL }) => {
  const index = new URL("THIRD_PARTY_BARCODE_NOTICES.txt", baseURL).pathname;
  for (const route of ["demo/", "demo/count/"]) {
    await page.goto(route);
    const notice = page.getByRole("link", { name: /Barcode reader licenses/ });
    await expect(notice).toHaveAttribute("href", index);
    await expect(page.locator('link[rel="license"]')).toHaveAttribute("href", index);
  }
  const notice = await request.get("THIRD_PARTY_BARCODE_NOTICES.txt");
  expect(notice.ok()).toBeTruthy();
  expect(notice.headers()["content-type"]).toContain("text/plain");
  const text = await notice.text();
  expect(text).toContain(manifest.wasmSha256);

  for (const { name, sha256 } of manifest.licenseFiles) {
    const path = "licenses/" + name;
    expect(text).toContain(path);
    const response = await request.get(path);
    expect(response.ok()).toBeTruthy();
    expect(createHash("sha256").update(await response.body()).digest("hex")).toBe(sha256);
  }
  const wasm = await request.get("vendor/zxing/zxing_reader.wasm");
  expect(wasm.ok()).toBeTruthy();
  expect(createHash("sha256").update(await wasm.body()).digest("hex")).toBe(manifest.wasmSha256);
  const writer = await request.get("vendor/zxing/zxing_writer.wasm");
  expect(writer.status()).toBe(404);
});
