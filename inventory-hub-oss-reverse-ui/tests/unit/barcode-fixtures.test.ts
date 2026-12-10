import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";

// The same zxing-wasm reader that the browser ponyfill uses (Safari / iPad / Firefox).
beforeAll(() => {
  const wasm = readFileSync(fileURLToPath(import.meta.resolve("zxing-wasm/reader/zxing_reader.wasm")));
  prepareZXingModule({
    overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) },
    fireImmediately: true,
  });
});

const fixture = (name: string) => new Blob([readFileSync(new URL(`../fixtures/barcodes/${name}`, import.meta.url))], { type: "image/png" });

describe("barcode fixtures decode with the bundled reader", () => {
  it.each([
    ["ean13-2012345678903.png", "2012345678903", "EAN13"],
    ["code128-A-1024.png", "A-1024", "Code128"],
    ["qr-B-0720.png", "B-0720", "QRCode"],
  ])("%s → %s", async (file, text, format) => {
    const results = await readBarcodes(fixture(file), { formats: [] });
    expect(results[0]?.text).toBe(text);
    expect(results[0]?.format).toBe(format);
  });

  it("finds nothing in an image without a barcode (control)", async () => {
    const blank = await sharp({ create: { width: 320, height: 160, channels: 3, background: "#ffffff" } })
      .png()
      .toBuffer();
    const results = await readBarcodes(new Blob([blank], { type: "image/png" }), { formats: [] });
    expect(results.filter((r) => r.isValid)).toHaveLength(0);
  });
});
