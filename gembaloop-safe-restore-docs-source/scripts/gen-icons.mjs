// Rasterises public/icons/icon.svg into the PNG sizes the PWA manifest and iOS need.
// Run after changing the SVG:  node scripts/gen-icons.mjs   (outputs are committed)
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const svg = await readFile(join(dir, 'icon.svg'));

await sharp(svg, { density: 300 }).resize(192, 192).png().toFile(join(dir, 'icon-192.png'));
await sharp(svg, { density: 300 }).resize(512, 512).png().toFile(join(dir, 'icon-512.png'));
await sharp(svg, { density: 300 }).resize(180, 180).png().toFile(join(dir, 'apple-touch-icon.png'));
// Maskable: the mark sits inside the central safe zone on a full-bleed background.
const inner = await sharp(svg, { density: 300 }).resize(360, 360).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#090e0c' } }).composite([{ input: inner, gravity: 'centre' }]).png().toFile(join(dir, 'icon-maskable-512.png'));
console.log('icons written to', dir);
