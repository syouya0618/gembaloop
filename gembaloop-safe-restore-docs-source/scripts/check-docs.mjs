// Documentation gate (no network):
//  1. every relative link / image in a Markdown file points to a file that exists
//  2. every guide that exists in English has its Japanese counterpart (x.md <-> x.ja.md) and vice versa
//  3. the shared contract files are byte-identical to the checksums recorded when they were received
//  4. no document advertises a public demo / deployment URL (none exists until a deployment is approved)
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const SKIP = new Set(['node_modules', '.next', '.git', '.pnpm-store', '.build', '.playwright', '.playwright-mcp', 'test-results', 'playwright-report', 'data', '.claude', '.agent-state', '.private']);
const problems = [];

// 5. design images whose origin is unconfirmed must stay out of the public tree (they live, git-ignored, under .private/)
const WITHHELD = ['design-mock-dark.png', 'wireframe.png'];
if (!readFileSync(join(ROOT, '.gitignore'), 'utf8').split('\n').map((l) => l.trim()).includes('/.private/')) problems.push('.gitignore: must ignore "/.private/"');
(function findWithheld(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) findWithheld(full);
    else if (WITHHELD.includes(name)) problems.push(`${relative(ROOT, full)}: this image is withheld from publication; keep it under .private/ only`);
  }
})(ROOT);

const mdFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIP.has(name)) walk(full);
    } else if (name.endsWith('.md')) mdFiles.push(full);
  }
})(ROOT);

// 1. links
const LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
for (const file of mdFiles) {
  const rel = relative(ROOT, file);
  // The contract is a verbatim shared document; its content is not ours to lint.
  if (rel.startsWith('contract/')) continue;
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const m of text.matchAll(LINK)) {
    const target = m[1];
    if (/^(https?:|mailto:|#|tel:)/.test(target)) continue;
    const path = decodeURIComponent(target.split('#')[0].split('?')[0]);
    if (path === '') continue;
    const abs = path.startsWith('/') ? join(ROOT, path) : resolve(dirname(file), path);
    if (!existsSync(abs)) problems.push(`${rel}: broken link → ${target}`);
  }
}

// 2. language pairs (docs/** and the two READMEs)
const paired = mdFiles.map((f) => relative(ROOT, f)).filter((f) => f.startsWith('docs/') || /^README(\.ja)?\.md$/.test(f));
for (const f of paired) {
  if (f.startsWith('docs/adr/') || f.startsWith('docs/design/')) continue; // single-language (bilingual inside the file)
  const other = f.endsWith('.ja.md') ? f.replace(/\.ja\.md$/, '.md') : f.replace(/\.md$/, '.ja.md');
  if (!existsSync(join(ROOT, other))) problems.push(`${f}: missing counterpart ${other}`);
}

// 3. contract integrity
const sums = join(ROOT, 'contract', 'CHECKSUMS.sha256');
if (!existsSync(sums)) problems.push('contract/CHECKSUMS.sha256 is missing');
else {
  for (const line of readFileSync(sums, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'))) {
    const [hash, name] = line.trim().split(/\s+/);
    const p = join(ROOT, 'contract', name);
    if (!existsSync(p)) problems.push(`contract/${name} is missing`);
    else if (createHash('sha256').update(readFileSync(p)).digest('hex') !== hash) problems.push(`contract/${name} differs from the agreed version (a contract change needs both sides)`);
  }
}

// 4. no invented public URLs
for (const file of mdFiles) {
  const rel = relative(ROOT, file);
  if (rel.startsWith('contract/')) continue;
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/https?:\/\/[^\s)>"'`]+/g)) {
    const url = m[0];
    if (/vercel\.app|netlify\.app|onrender\.com|fly\.dev|herokuapp\.com|pages\.dev/.test(url)) problems.push(`${rel}: hosted URL "${url}" — do not document a public deployment before one is approved`);
  }
  for (const name of WITHHELD) if (text.includes(name)) problems.push(`${rel}: refers to the withheld image "${name}"`);
}

if (problems.length > 0) {
  console.error(`check:docs — ${problems.length} problem(s):\n` + problems.map((p) => `  ${p}`).join('\n'));
  process.exit(1);
}
console.log(`check:docs — ${mdFiles.length} Markdown files, links / language pairs / contract checksums OK`);
