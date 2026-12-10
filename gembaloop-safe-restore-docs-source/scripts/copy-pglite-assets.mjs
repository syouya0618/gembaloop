// Copies the PGlite WASM runtime into public/pglite so the /demo route can load it
// from the same origin (no CDN, no external network). Runs on postinstall and before build.
import { cp, mkdir, readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

let distDir;
try {
  distDir = dirname(require.resolve('@electric-sql/pglite'));
} catch {
  console.warn('[pglite-assets] @electric-sql/pglite is not installed yet; skipping.');
  process.exit(0);
}

const target = join(root, 'public', 'pglite');
await mkdir(target, { recursive: true });
const wanted = (await readdir(distDir)).filter((f) => /\.(wasm|data)$/.test(f));
if (wanted.length === 0) {
  console.error(`[pglite-assets] no .wasm/.data files found in ${distDir}`);
  process.exit(1);
}
for (const file of wanted) {
  await cp(join(distDir, file), join(target, file));
  const { size } = await stat(join(target, file));
  console.log(`[pglite-assets] ${file} (${(size / 1024 / 1024).toFixed(1)} MB)`);
}
