/**
 * Regenerates the PWA PNG icons from public/icons/icon.svg (run after changing the logo or colours).
 *   pnpm gen:icons
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
const svg = readFileSync(join(dir, "icon.svg"));
// Maskable icons need a safe zone: draw the logo smaller on a full-bleed background.
const maskable = Buffer.from(
  svg.toString("utf8").replace('rx="96"', 'rx="0"').replace("translate(64 64) scale(8)", "translate(112 112) scale(6)"),
);

for (const [name, size, source] of [
  ["icon-192.png", 192, svg],
  ["icon-512.png", 512, svg],
  ["apple-touch-icon.png", 180, maskable],
  ["icon-maskable-512.png", 512, maskable],
] as const) {
  const png = await sharp(source, { density: 300 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
  writeFileSync(join(dir, name), png);
  console.log(`wrote public/icons/${name} (${size}×${size})`);
}
