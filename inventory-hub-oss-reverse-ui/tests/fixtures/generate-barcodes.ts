/**
 * Generates the barcode images used by tests and docs (fictional codes only).
 *   node tests/fixtures/generate-barcodes.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";

// Hand the WebAssembly binary over directly: never fetched from a CDN.
const wasm = readFileSync(fileURLToPath(import.meta.resolve("zxing-wasm/writer/zxing_writer.wasm")));
prepareZXingModule({
  overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) },
  fireImmediately: true,
});

const out = join(dirname(fileURLToPath(import.meta.url)), "barcodes");
mkdirSync(out, { recursive: true });
for (const [file, text, format] of [
  ["ean13-2012345678903.png", "2012345678903", "EAN13"],
  ["code128-A-1024.png", "A-1024", "Code128"],
  ["qr-B-0720.png", "B-0720", "QRCode"],
] as const) {
  const result = await writeBarcode(text, { format, scale: 4 } as Parameters<typeof writeBarcode>[1]);
  if (!result.image) throw new Error(`${file}: ${result.error}`);
  writeFileSync(join(out, file), Buffer.from(await result.image.arrayBuffer()));
  console.log(`wrote tests/fixtures/barcodes/${file}`);
}
