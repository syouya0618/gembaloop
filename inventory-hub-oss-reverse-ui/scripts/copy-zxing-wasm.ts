/**
 * Copies the barcode reader WebAssembly binary into public/vendor/zxing/ so the browser loads it
 * from this app instead of a CDN (works offline / on closed networks and under a strict CSP).
 * Verifies the file against the SHA-256 published by the zxing-wasm package.
 */
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = fileURLToPath(import.meta.resolve("zxing-wasm/reader/zxing_reader.wasm"));
const { ZXING_WASM_SHA256 } = (await import("zxing-wasm/reader")) as { ZXING_WASM_SHA256: string };
const digest = createHash("sha256").update(readFileSync(source)).digest("hex");
if (digest !== ZXING_WASM_SHA256) {
  console.error(`zxing_reader.wasm checksum mismatch: expected ${ZXING_WASM_SHA256}, got ${digest}`);
  process.exit(1);
}
const targetDir = join(root, "public", "vendor", "zxing");
mkdirSync(targetDir, { recursive: true });
copyFileSync(source, join(targetDir, "zxing_reader.wasm"));
console.log(`copied zxing_reader.wasm (sha256 ${digest.slice(0, 16)}…) to public/vendor/zxing/`);
