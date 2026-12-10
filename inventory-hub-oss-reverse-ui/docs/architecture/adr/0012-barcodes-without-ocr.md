# ADR 0012 — Barcodes in the browser; no cloud OCR

## Decision

- The scanner uses the browser's native `BarcodeDetector` when available (Chrome/Edge/Android) and otherwise the
  `barcode-detector` ponyfill backed by `zxing-wasm` (Safari/iPad, Firefox). The WebAssembly binary is copied into
  `public/vendor/zxing/` at install time (checksum verified) and served by the app — no CDN, works under the strict CSP.
- Fallbacks are always visible: camera denied / not available / insecure origin → explanation + **read from photo** +
  **type it in**. A code that is not in the item master can be used as the SKU directly.
- Lookup order: item barcode, then normalised SKU; existing lines with the same SKU in the session are shown.
- Reading printed forms with cloud OCR is not part of V1 (external paid API, every form layout is different). It can be
  added as an optional extension.

## Verification status

Decoding is verified with generated EAN-13 / Code 128 / QR fixtures (unit test) and through the photo path in a real
browser, including the forced WebAssembly path. **Live camera scanning on a physical device was not verified** in the
build environment (no camera); see docs/verification.
