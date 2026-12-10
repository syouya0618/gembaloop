# README screenshots

Real screens of the published demo (the link at the top of [README.md](../../../README.md)), with its fictional sample
data only. Taken on 2026-12-05 from the site published from `main` at `d28cfc3`; its `demo/index.html` and script
bundle were byte-identical to `pnpm build:pages` of the same tree.

| File                            | Screen                                                                        | Viewport (CSS px)  | Output (px) |
| ------------------------------- | ----------------------------------------------------------------------------- | ------------------ | ----------- |
| `hero-{ja,en}.webp`             | Dashboard as a first visitor sees it: demo guide at step 1, 9 / 12 counted    | 1280 wide (see 2.) | 1600 wide   |
| `hero-phone-{ja,en}.webp`       | The same dashboard on a phone; the README shows it on screens up to 640 px    | 430 × 932          | 720 × 1561  |
| `step1-scan-{ja,en}.webp`       | Count line after the photo scan: B-0720 at B-01, quantity 40 (not saved yet)  | 430 × 932          | 720 × 1561  |
| `step2-duplicates-{ja,en}.webp` | Duplicates: B-0720 at B-01 (40) and B-04 (12), to review                      | 430 × 932          | 720 × 1561  |
| `step3-export-{ja,en}.webp`     | Count sessions after the final export, with the "final export created" notice | 430 × 932          | 720 × 1561  |

`ja` is the Japanese UI for README.ja.md, `en` the English UI for README.md. Each file has its alt text in the README
of its language.

## Taking them again

Use this when the screens they show change (see CONTRIBUTING.md, "Keep the demo in step"). The tools are already dev
dependencies: Playwright (`@playwright/test`) and sharp.

The demo derives the session name, the due date and the times from the day it is opened (`src/client/demo/seed.ts`),
so retaken images show other dates. The alt texts avoid them; if you mention a date or a session name in an alt text
or caption, update it in both READMEs.

1. **Browser.** Chromium, a new browser context per language with no stored cookies or data: `colorScheme: "dark"`
   (with no theme chosen the demo follows the system theme), `locale: "ja-JP"` or `"en-US"`, `deviceScaleFactor: 2`.
   Open the published demo, or `pnpm build:pages` and `pnpm serve:pages` for the same files locally.
2. **Hero.** Viewport 1280 × 1000. Open `demo/`, wait for the demo guide and the fonts, and measure the bottom of the
   four metric cards (`.metrics`). Resize the viewport to 1280 × (that bottom + 12 px) — the sidebar fills the viewport
   height, so it then ends cleanly — move the pointer to a corner and take a screenshot of the viewport.
3. **Phone hero.** Viewport 430 × 932 with `isMobile` and `hasTouch`; open `demo/`, wait for the demo guide and take a
   screenshot of the viewport.
4. **Phone scenes**, same phone viewport, all in one context (the demo keeps its data in the browser):
   1. Open `demo/?zxing=1` (forces the WebAssembly barcode reader, as `tests/pages/static-demo.spec.ts` does; a
      headless browser has no camera). In the guide's step 1 choose **Scan**, then choose the photo
      `tests/fixtures/barcodes/qr-B-0720.png`. Choose **Open existing line**, type 40 as the quantity and take
      `step1-scan` before saving. Save.
   2. Open `demo/count?state=pending` and count the remaining lines: B-0720 at B-04 → 12, M-0090 → 0.
   3. Open `demo/duplicates`, mark A-1024 reviewed and wait until its notice has gone. Scroll the B-0720 group to 70 px
      below the top of the viewport, move the pointer to a corner (no hover effect) and take `step2-duplicates`. Mark
      B-0720 reviewed.
   4. Open `demo/sessions`, close the session (confirm), wait until that notice has gone, create the final export
      (confirm) and take `step3-export` while "final export created" is shown. Download the CSV and check that it
      lists A-1024, B-0720 and M-0090.
5. **Convert** with sharp: hero to 1600 px wide, phone images to 720 px wide, then
   `webp({ quality: 85, effort: 6, smartSubsample: true })`. sharp copies no metadata (EXIF, XMP, ICC) unless asked;
   `pnpm check:secrets` looks into PNG text chunks but not into WebP, so convert with sharp or check the files
   yourself. At this quality the text looked the same as lossless WebP when compared at 1:1; the ten files are about
   630 kB together, and a README shows four of them.
6. **Look at every image** before committing: dark theme, no browser bar, address, account or personal name; only the
   demo's fictional names (Workshop A, Demo admin, Worker A and B) and items (A-1024, B-0720, M-0090, …).
