/**
 * Draws the README's animated walkthrough (docs/images/demo-flow-ja.svg, docs/images/demo-flow-en.svg) and its still
 * version (…-static.svg, chosen by the README's <picture> for prefers-reduced-motion):
 * CSV import → count entry → differences and duplicates → close, finalise and export.
 *   pnpm gen:demo-flow
 *
 * Rules (checked by `pnpm check:docs`): CSS animation only — no script, no event handlers, no external fonts, images or
 * links — so it renders the same through GitHub's <img> proxy and sends nothing anywhere; role="img" with <title> and
 * <desc>; a static four-step overview is shown when CSS is not applied or the viewer asks for reduced motion.
 * Data: the fictional rows of the demo (src/client/demo/seed.ts). Colours: the dark theme tokens (src/app/globals.css).
 * When the main path of the app or the demo changes, update the copy below and regenerate both files.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const C = {
  bg: "#0b1018",
  panel: "#111b27",
  panel2: "#142131",
  input: "#0d1621",
  line: "#283747",
  muted: "#9fb1c4",
  text: "#e6eef6",
  accent: "#59dfcc",
  accentInk: "#092a26",
  accentBg: "#153936",
  warn: "#f7bf70",
  warnBg: "#382c1d",
};
const SANS = "system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', 'Yu Gothic', Meiryo, sans-serif";
const MONO = "ui-monospace, Menlo, Consolas, 'DejaVu Sans Mono', monospace";
const SCENE_SECONDS = 4;

interface Copy {
  lang: "ja" | "en";
  title: string;
  desc: string;
  steps: [string, string, string, string];
  captions: [string, string, string, string];
  overview: [string, string, string][];
  overviewCaption: string;
  importFile: string;
  importRows: string[];
  preview: string;
  add: string;
  importButton: string;
  imported: string;
  scan: string;
  skuLabel: string;
  itemName: string;
  qtyLabel: string;
  save: string;
  counted: string;
  dupTitle: string;
  dupRows: [string, string][];
  dupNote: string;
  toReview: string;
  reviewed: string;
  reviewButton: string;
  states: [string, string, string];
  exportCard: string;
  exportFile: string;
  sameBytes: string;
  downloadButton: string;
  saved: string;
}

const JA: Copy = {
  lang: "ja",
  title: "Inventory Hub の操作デモ：CSV 取込 → 棚卸し入力 → 差分・重複確認 → 確定・CSV 出力",
  desc:
    "架空のデータによるアニメーション。1. 品目の CSV を取り込み、プレビューで確認してから登録する。" +
    "2. バーコードをスキャンして品番 B-0720 の明細を開き、数量を 30 から 40 にして保存する。" +
    "3. 入力率が 9/12 から 12/12 になり、品番 A-1024 の重複候補（A-01 に 128 個、A-03 に 32 個）を場所違いとして確認済みにする。" +
    "4. 棚卸し回を締了して確定出力を作り、CSV をダウンロードする。何度ダウンロードしても同じ内容。",
  steps: ["CSV 取込", "棚卸し入力", "差分・重複", "確定・出力"],
  captions: [
    "CSV を取り込む：プレビューで確認してから登録",
    "スキャンして数量を入力：未入力と 0 は別もの",
    "差分と重複を確認：場所違いか二重計上か",
    "締めて確定し CSV 出力：何度でも同じ内容",
  ],
  overview: [
    ["CSV 取込", "品目を CSV で登録。", "プレビューで確認してから。"],
    ["棚卸し入力", "スキャンか品番で開き、", "数量を入力（0 と未入力は別）。"],
    ["差分・重複確認", "未入力と重複候補を", "確かめて確認済みにする。"],
    ["確定・CSV 出力", "締めて確定出力を作り、", "CSV をダウンロード。"],
  ],
  overviewCaption: "デモの流れ（静止表示）",
  importFile: "items.csv",
  importRows: ["品番,品名,場所", "A-1024,マウント…,A-01", "B-0720,六角ボルト…,B-01", "M-0090,ステンレス…,C-01"],
  preview: "プレビュー",
  add: "追加",
  importButton: "取り込む",
  imported: "3 件を登録",
  scan: "スキャン中",
  skuLabel: "品番",
  itemName: "六角ボルト M8 · B-01",
  qtyLabel: "数量",
  save: "保存する",
  counted: "入力済み",
  dupTitle: "重複候補 A-1024",
  dupRows: [
    ["A-01", "128 個"],
    ["A-03", "32 個"],
  ],
  dupNote: "場所違い（二重計上ではない）",
  toReview: "要確認",
  reviewed: "確認済み",
  reviewButton: "確認済みにする",
  states: ["入力受付中", "締了済み", "出力済み"],
  exportCard: "確定出力（CSV）",
  exportFile: "stocktake-final.csv",
  sameBytes: "再ダウンロードしても同じ内容",
  downloadButton: "CSV をダウンロード",
  saved: "保存しました",
};

const EN: Copy = {
  lang: "en",
  title: "Inventory Hub walkthrough: CSV import → counting → differences and duplicates → final CSV export",
  desc:
    "Animation with fictional data. 1. Import items from a CSV file after checking the preview. " +
    "2. Scan a barcode to open the line of item B-0720, change the quantity from 30 to 40 and save. " +
    "3. Progress goes from 9/12 to 12/12; the duplicate candidate A-1024 (128 pcs at A-01, 32 pcs at A-03) is marked " +
    "reviewed as two locations. 4. Close the count session, create the final export and download the CSV; every " +
    "download is identical.",
  steps: ["Import", "Count", "Review", "Export"],
  captions: [
    "Import a CSV — check the preview, then add",
    "Scan and enter quantities — empty is not 0",
    "Check differences and duplicate lines",
    "Close, finalise and export the CSV",
  ],
  overview: [
    ["Import", "Add items from a CSV file", "after checking the preview."],
    ["Count", "Scan or type a code, then", "enter the quantity (0 ≠ empty)."],
    ["Review", "Check lines not counted", "and duplicate candidates."],
    ["Finalise & export", "Close the count, create the", "final export, download CSV."],
  ],
  overviewCaption: "The demo in four steps (static view)",
  importFile: "items.csv",
  importRows: ["sku,name,location", "A-1024,Mounting…,A-01", "B-0720,Hex bolt…,B-01", "M-0090,Stainless…,C-01"],
  preview: "Preview",
  add: "new",
  importButton: "Import",
  imported: "3 items added",
  scan: "Scanning",
  skuLabel: "Item code",
  itemName: "Hex bolt M8 · B-01",
  qtyLabel: "Quantity",
  save: "Save",
  counted: "counted",
  dupTitle: "Duplicate A-1024",
  dupRows: [
    ["A-01", "128 pcs"],
    ["A-03", "32 pcs"],
  ],
  dupNote: "Two locations, not a double count",
  toReview: "to review",
  reviewed: "reviewed",
  reviewButton: "Mark reviewed",
  states: ["Active", "Closed", "Exported"],
  exportCard: "Final export (CSV)",
  exportFile: "stocktake-final.csv",
  sameBytes: "Every download is identical",
  downloadButton: "Download CSV",
  saved: "Saved",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function text(
  x: number,
  y: number,
  s: string,
  size: number,
  opts: { fill?: string; weight?: number; anchor?: string; mono?: boolean } = {},
) {
  const attrs = [
    `x="${x}"`,
    `y="${y}"`,
    `font-size="${size}"`,
    `fill="${opts.fill ?? C.text}"`,
    opts.weight ? `font-weight="${opts.weight}"` : "",
    opts.anchor ? `text-anchor="${opts.anchor}"` : "",
    opts.mono ? `font-family="${MONO}"` : "",
  ].filter(Boolean);
  return `<text ${attrs.join(" ")}>${esc(s)}</text>`;
}

function pill(x: number, y: number, w: number, label: string, kind: "ok" | "warn" | "plain", cls = "") {
  const fill = kind === "ok" ? C.accentBg : kind === "warn" ? C.warnBg : C.panel2;
  const ink = kind === "ok" ? C.accent : kind === "warn" ? C.warn : C.muted;
  const stroke = kind === "plain" ? ` stroke="${C.line}"` : "";
  return `<g${cls ? ` class="${cls}"` : ""}><rect x="${x}" y="${y}" width="${w}" height="30" rx="6" fill="${fill}"${stroke}/>${text(x + w / 2, y + 21, label, 16, { fill: ink, weight: 650, anchor: "middle" })}</g>`;
}

function button(x: number, y: number, w: number, label: string, primary = true) {
  return `<rect x="${x}" y="${y}" width="${w}" height="46" rx="9" fill="${primary ? C.accent : C.panel}" stroke="${primary ? C.accent : C.line}"/>${text(x + w / 2, y + 30, label, 19, { fill: primary ? C.accentInk : C.text, weight: 700, anchor: "middle" })}<circle class="tap" cx="${x + w / 2}" cy="${y + 23}" r="30" fill="none" stroke="${C.text}" stroke-width="3" opacity="0"/>`;
}

const panel = (x: number, y: number, w: number, h: number) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${C.panel}" stroke="${C.line}"/>`;

function sceneImport(c: Copy) {
  const rows = c.importRows.map((r, i) => text(56, 168 + i * 34, r, 15, { fill: i === 0 ? C.muted : C.text, mono: true })).join("");
  const preview = c.importRows
    .slice(1)
    .map((r, i) => {
      const y = 150 + i * 48;
      return `${text(352, y + 21, r.split(",")[0] as string, 20, { mono: true, weight: 700 })}${pill(560, y, 96, c.add, "ok")}`;
    })
    .join("");
  return `${panel(40, 104, 248, 270)}<path d="M248 104h40v40" fill="${C.panel2}" stroke="${C.line}"/>${text(56, 136, c.importFile, 19, { mono: true, weight: 700, fill: C.accent })}${rows}
<path d="M296 239h20m-8-9 9 9-9 9" fill="none" stroke="${C.accent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
${panel(332, 92, 348, 290)}${text(352, 128, c.preview, 20, { weight: 700 })}${preview}${button(352, 316, 160, c.importButton)}<g class="after">${text(528, 345, `✓ ${c.imported}`, 15, { fill: C.accent, weight: 650 })}</g>`;
}

function sceneCount(c: Copy) {
  const bars = [0, 7, 11, 20, 24, 33, 40, 44, 53, 60, 64, 73, 80, 87, 91, 100, 107, 111, 120, 127, 131, 140]
    .map((dx, i) => `<rect x="${97 + dx}" y="190" width="${i % 3 === 0 ? 5 : 3}" height="86" fill="${C.text}"/>`)
    .join("");
  const corners = `<path d="M72 150v-24h24M264 126h24v24M72 302v24h24M264 326h24v-24" fill="none" stroke="${C.accent}" stroke-width="5" stroke-linecap="round"/>`;
  return `${panel(40, 92, 272, 290)}<rect x="64" y="118" width="232" height="216" rx="10" fill="${C.input}"/>${corners}${bars}<rect class="laser" x="78" y="160" width="204" height="3" fill="${C.accent}"/>${text(176, 364, c.scan, 17, { fill: C.muted, anchor: "middle" })}
${panel(332, 92, 348, 290)}${text(352, 126, c.skuLabel, 15, { fill: C.muted })}${text(352, 158, "B-0720", 26, { mono: true, weight: 700 })}${text(352, 188, c.itemName, 18, { fill: C.muted })}${text(352, 226, c.qtyLabel, 15, { fill: C.muted })}
<rect x="352" y="238" width="48" height="48" rx="9" fill="${C.panel2}" stroke="${C.line}"/>${text(376, 270, "−", 24, { anchor: "middle" })}<rect x="408" y="238" width="104" height="48" rx="9" fill="${C.input}" stroke="${C.line}"/><g class="before">${text(460, 272, "30", 28, { mono: true, weight: 700, anchor: "middle" })}</g><g class="after">${text(460, 272, "40", 28, { mono: true, weight: 700, anchor: "middle", fill: C.accent })}</g><rect x="520" y="238" width="48" height="48" rx="9" fill="${C.panel2}" stroke="${C.line}"/>${text(544, 270, "+", 24, { anchor: "middle" })}
<rect x="584" y="238" width="76" height="48" rx="9" fill="${C.panel2}" stroke="${C.line}"/>${text(622, 270, "+10", 19, { mono: true, weight: 700, anchor: "middle" })}<circle class="tap" cx="622" cy="262" r="30" fill="none" stroke="${C.text}" stroke-width="3" opacity="0"/>
<rect x="352" y="312" width="308" height="46" rx="9" fill="${C.accent}"/>${text(506, 342, c.save, 19, { fill: C.accentInk, weight: 700, anchor: "middle" })}`;
}

function sceneReview(c: Copy) {
  const r = 70;
  const circumference = (2 * Math.PI * r).toFixed(2);
  const rows = c.dupRows
    .map(([loc, qty], i) => {
      const y = 182 + i * 44;
      return `<rect x="316" y="${y - 28}" width="344" height="38" rx="7" fill="${C.panel2}"/>${text(332, y - 2, loc, 20, { mono: true, weight: 700 })}${text(644, y - 2, qty, 20, { mono: true, anchor: "end" })}`;
    })
    .join("");
  return `${panel(40, 92, 240, 290)}<circle cx="160" cy="222" r="${r}" fill="none" stroke="${C.line}" stroke-width="14"/><circle class="ring" cx="160" cy="222" r="${r}" fill="none" stroke="${C.accent}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="0" transform="rotate(-90 160 222)"/>
<g class="before">${text(160, 232, "9 / 12", 26, { mono: true, weight: 700, anchor: "middle" })}</g><g class="after">${text(160, 232, "12 / 12", 26, { mono: true, weight: 700, anchor: "middle", fill: C.accent })}</g>${text(160, 340, c.counted, 18, { fill: C.muted, anchor: "middle" })}
${panel(300, 92, 380, 290)}${text(316, 128, c.dupTitle, 21, { weight: 700 })}${pill(560, 106, 104, c.toReview, "warn", "before")}${pill(560, 106, 104, c.reviewed, "ok", "after")}${rows}${text(316, 262, c.dupNote, 16, { fill: C.muted })}${button(316, 314, 220, c.reviewButton)}`;
}

function sceneExport(c: Copy) {
  const states = c.states
    .map((s, i) => {
      const x = 56 + i * 216;
      const arrow =
        i < 2
          ? `<path d="M${x + 172} 133h28m-8-8 8 8-8 8" fill="none" stroke="${C.muted}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`
          : "";
      if (i === 1) return `${pill(x, 118, 160, s, "warn", "before")}${pill(x, 118, 160, s, "plain", "after")}${arrow}`;
      if (i === 2) return `${pill(x, 118, 160, s, "plain", "before")}${pill(x, 118, 160, s, "ok", "after")}`;
      return `${pill(x, 118, 160, s, "plain")}${arrow}`;
    })
    .join("");
  return `${states}
${panel(56, 176, 608, 206)}<rect x="80" y="202" width="64" height="64" rx="12" fill="${C.accentBg}"/><path d="M112 216v28m-11-11 11 11 11-11M96 252v6h32v-6" fill="none" stroke="${C.accent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
${text(164, 226, c.exportCard, 22, { weight: 700 })}${text(164, 258, c.exportFile, 18, { mono: true, fill: C.muted })}${text(80, 300, "SHA-256 3f9a…c21e", 16, { mono: true, fill: C.muted })}${text(80, 326, c.sameBytes, 16, { fill: C.muted })}${button(436, 312, 208, c.downloadButton)}<g class="after">${text(540, 296, `✓ ${c.saved}`, 16, { fill: C.accent, weight: 650, anchor: "middle" })}</g>`;
}

function overview(c: Copy) {
  return c.overview
    .map(([title, a, b], i) => {
      const x = 24 + (i % 2) * 344;
      const y = 84 + Math.floor(i / 2) * 172;
      return `${panel(x, y, 328, 160)}<circle cx="${x + 38}" cy="${y + 40}" r="19" fill="${C.accentBg}"/>${text(x + 38, y + 47, String(i + 1), 20, { fill: C.accent, weight: 700, anchor: "middle", mono: true })}${text(x + 70, y + 48, title, 22, { weight: 700 })}${text(x + 24, y + 96, a, 17, { fill: C.muted })}${text(x + 24, y + 124, b, 17, { fill: C.muted })}`;
    })
    .join("");
}

function stepBar(c: Copy, animated: boolean) {
  return c.steps
    .map((label, i) => {
      const x = 24 + i * 172;
      const highlight = animated
        ? `<rect class="dot s${i + 1}" x="${x}" y="482" width="160" height="40" rx="8" fill="${C.accentBg}" stroke="${C.accent}" opacity="0"/>`
        : "";
      return `<rect x="${x}" y="482" width="160" height="40" rx="8" fill="${C.panel}" stroke="${C.line}"/>${highlight}${text(x + 80, 508, `${i + 1}. ${label}`, 17, { weight: 650, anchor: "middle" })}`;
    })
    .join("");
}

/** The still image: the four-step overview only, no animation (used for prefers-reduced-motion in the README). */
function staticSvg(c: Copy): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 540" width="720" height="540" role="img" aria-labelledby="demo-flow-title demo-flow-desc" lang="${c.lang}" font-family="${SANS}">
<title id="demo-flow-title">${esc(c.title)}</title>
<desc id="demo-flow-desc">${esc(c.desc)}</desc>
${header()}
<g>${overview(c)}${text(360, 454, c.overviewCaption, 22, { weight: 700, anchor: "middle" })}</g>
${stepBar(c, false)}
</svg>
`;
}

function header(): string {
  return `<rect width="720" height="540" rx="18" fill="${C.bg}"/>
<g transform="translate(24 16)"><rect width="36" height="36" rx="8" fill="${C.panel}" stroke="${C.line}"/><g transform="translate(6 6) scale(0.5)" fill="none" stroke="${C.accent}" stroke-width="3" stroke-linejoin="round"><path d="M24 3 43 14v21L24 46 5 35V14Z M5 14l19 11 19-11M24 25v21M15 8l19 11v11l-10 6"/></g></g>
${text(72, 41, "Inventory Hub", 21, { weight: 700 })}${text(232, 41, "OSS", 14, { fill: C.accent, weight: 700, mono: true })}
<rect x="616" y="18" width="80" height="32" rx="7" fill="${C.panel}" stroke="${C.line}"/>${text(656, 40, "DEMO", 15, { fill: C.muted, weight: 700, anchor: "middle", mono: true })}`;
}

function svg(c: Copy): string {
  const total = SCENE_SECONDS * 4;
  const delays = [0, 1, 2, 3].map((i) => `.s${i + 1}{animation-delay:${i * SCENE_SECONDS}s}`).join("");
  const scenes = [sceneImport(c), sceneCount(c), sceneReview(c), sceneExport(c)]
    .map(
      (body, i) =>
        `<g class="scene s${i + 1}" opacity="0">${body}${text(360, 454, c.captions[i] as string, 24, { weight: 700, anchor: "middle" })}</g>`,
    )
    .join("\n");
  const style = [
    `.scene,.dot{animation:show ${total}s linear infinite both}${delays}`,
    "@keyframes show{0%{opacity:0}2%{opacity:1}23%{opacity:1}25%{opacity:0}100%{opacity:0}}",
    `.overview{opacity:0}`,
    `.tap{transform-box:fill-box;transform-origin:center;animation:tap ${SCENE_SECONDS}s ease-out infinite}`,
    "@keyframes tap{0%,40%{opacity:0;transform:scale(.6)}55%{opacity:.9;transform:scale(1)}80%,100%{opacity:0;transform:scale(1.4)}}",
    `.before{animation:before ${SCENE_SECONDS}s steps(1,end) infinite}.after{opacity:0;animation:after ${SCENE_SECONDS}s steps(1,end) infinite}`,
    "@keyframes before{0%{opacity:1}55%{opacity:0}100%{opacity:0}}@keyframes after{0%{opacity:0}55%{opacity:1}100%{opacity:1}}",
    `.laser{animation:laser 2s ease-in-out infinite alternate}@keyframes laser{from{transform:translateY(0)}to{transform:translateY(150px)}}`,
    `.ring{animation:ring ${SCENE_SECONDS}s ease-in-out infinite}@keyframes ring{0%,30%{stroke-dashoffset:110}60%,100%{stroke-dashoffset:0}}`,
    "@media (prefers-reduced-motion:reduce){.scene,.dot{animation:none;opacity:0}.overview{opacity:1}.tap,.before,.after,.laser,.ring{animation:none}}",
  ].join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 540" width="720" height="540" role="img" aria-labelledby="demo-flow-title demo-flow-desc" lang="${c.lang}" font-family="${SANS}">
<title id="demo-flow-title">${esc(c.title)}</title>
<desc id="demo-flow-desc">${esc(c.desc)}</desc>
<style>
${style}
</style>
${header()}
<g class="overview">${overview(c)}${text(360, 454, c.overviewCaption, 22, { weight: 700, anchor: "middle" })}</g>
${scenes}
${stepBar(c, true)}
</svg>
`;
}

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "images");
for (const copy of [JA, EN]) {
  for (const [name, body] of [
    [`demo-flow-${copy.lang}.svg`, svg(copy)],
    [`demo-flow-${copy.lang}-static.svg`, staticSvg(copy)],
  ] as const) {
    writeFileSync(join(outDir, name), body);
    console.log(`wrote docs/images/${name} (${Buffer.byteLength(body)} bytes)`);
  }
}
