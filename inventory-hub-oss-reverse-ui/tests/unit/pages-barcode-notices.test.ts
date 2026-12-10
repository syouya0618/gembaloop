import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { barcodeReaderNotices } from "../../static-demo/zxing-notices.ts";
import manifest from "../../static-demo/licenses/barcode-reader.json" with { type: "json" };

const wasm = readFileSync(fileURLToPath(import.meta.resolve("zxing-wasm/reader/zxing_reader.wasm")));

describe("offline Pages barcode reader notices", () => {
  it("emits an index and all byte-exact pinned license files", () => {
    const [index, ...licenses] = barcodeReaderNotices(wasm, "3.2.5");
    expect(index?.fileName).toBe("THIRD_PARTY_BARCODE_NOTICES.txt");
    expect(index?.source.toString()).toContain(manifest.wasmSha256);
    expect(licenses).toHaveLength(manifest.licenseFiles.length);
    for (const { name, sha256 } of manifest.licenseFiles) {
      const f = licenses.find((a) => a.fileName === "licenses/" + name);
      if (!f) throw new Error("Missing license " + name);
      expect(createHash("sha256").update(f.source).digest("hex")).toBe(sha256);
      expect(index?.source.toString()).toContain("licenses/" + name);
    }
  });
  it("refuses changed reader bytes or dependency version", () => {
    const changed = Buffer.from(wasm);
    changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1;
    expect(() => barcodeReaderNotices(changed, "3.2.5")).toThrow(/provenance changed/);
    expect(() => barcodeReaderNotices(wasm, "3.2.6")).toThrow(/provenance changed/);
  });
});
