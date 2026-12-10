import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ZXING_CPP_COMMIT, ZXING_WASM_SHA256, ZXING_WASM_VERSION } from "zxing-wasm/reader";
import manifest from "./licenses/barcode-reader.json" with { type: "json" };

const licenseDir = join(dirname(fileURLToPath(import.meta.url)), "licenses");
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** This is the barcode-reader subset, not a whole-app license inventory. Fails offline if provenance has drifted. */
export function barcodeReaderNotices(wasm: Buffer, detectorVersion: string) {
  if (
    ZXING_WASM_VERSION !== manifest.wasmPackageVersion ||
    ZXING_CPP_COMMIT !== manifest.zxingCppCommit ||
    ZXING_WASM_SHA256 !== manifest.wasmSha256 ||
    sha256(wasm) !== manifest.wasmSha256 ||
    detectorVersion !== manifest.detectorPackageVersion
  ) {
    throw new Error("Barcode reader provenance changed. Review the pinned Pages notice files before publishing.");
  }

  return [
    { fileName: "THIRD_PARTY_BARCODE_NOTICES.txt", source: readFileSync(join(licenseDir, "BARCODE-NOTICES.txt")) },
    ...manifest.licenseFiles.map(({ name, sha256: expected }) => {
      const source = readFileSync(join(licenseDir, name));
      if (sha256(source) !== expected) throw new Error("Barcode reader notice checksum changed: " + name);
      return { fileName: "licenses/" + name, source };
    }),
  ];
}
