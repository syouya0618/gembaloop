"use client";

/**
 * Barcode reading in the browser. Uses the native BarcodeDetector when the browser has it
 * (Chrome/Edge/Android) and otherwise the zxing-wasm based ponyfill (Safari/iPad, Firefox).
 * The WebAssembly file is served from this app (/vendor/zxing/), never from a CDN.
 */

/** Path the app's own files are served under: "/" in the Next.js app, the repository path in the static Pages demo. */
let assetBase = "/";

/** Called once by the static demo entry (static-demo/main.tsx) before anything is rendered. */
export function setAssetBase(base: string): void {
  assetBase = base.endsWith("/") ? base : `${base}/`;
}

const FORMATS = [
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_128",
  "code_39",
  "code_93",
  "itf",
  "codabar",
  "qr_code",
  "data_matrix",
] as const;

export interface Detector {
  detect(source: ImageBitmapSource): Promise<{ rawValue: string }[]>;
}

let cached: Promise<Detector> | null = null;

interface NativeDetectorCtor {
  new (options?: { formats?: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

export function getDetector(): Promise<Detector> {
  cached ??= (async () => {
    const native = (globalThis as unknown as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector;
    if (native && !new URLSearchParams(location.search).has("zxing")) {
      try {
        const supported = await native.getSupportedFormats();
        const formats = FORMATS.filter((f) => supported.includes(f));
        if (formats.length > 0) return new native({ formats });
      } catch {
        // fall through to the ponyfill
      }
    }
    const mod = await import("barcode-detector/ponyfill");
    mod.prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? `${assetBase}vendor/zxing/${path}` : prefix + path),
      },
      fireImmediately: true,
    });
    return new mod.BarcodeDetector({ formats: [...FORMATS] }) as unknown as Detector;
  })();
  cached.catch(() => {
    cached = null;
  });
  return cached;
}

export type CameraProblem = "insecure" | "unsupported" | "denied" | "noCamera" | "failed";

export async function openCamera(): Promise<MediaStream> {
  if (!window.isSecureContext) throw Object.assign(new Error("insecure"), { problem: "insecure" as CameraProblem });
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("unsupported"), { problem: "unsupported" as CameraProblem });
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (error) {
    const name = (error as DOMException).name;
    const problem: CameraProblem =
      name === "NotAllowedError" || name === "SecurityError"
        ? "denied"
        : name === "NotFoundError" || name === "OverconstrainedError"
          ? "noCamera"
          : "failed";
    throw Object.assign(new Error(problem), { problem });
  }
}

export async function decodeImageFile(file: File): Promise<string | null> {
  const detector = await getDetector();
  const bitmap = await createImageBitmap(file);
  try {
    const found = await detector.detect(bitmap);
    return found[0]?.rawValue ?? null;
  } finally {
    bitmap.close();
  }
}
