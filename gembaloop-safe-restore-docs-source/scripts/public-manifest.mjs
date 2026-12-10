// Lists every file that would be published: the working tree minus what .gitignore excludes.
// It does not need a git repository, so it can be reviewed BEFORE the first commit. After `git add -A`,
// `git ls-files` must list exactly the same paths.
//
//   pnpm manifest            → "<sha256>\t<bytes>\t<path>" per file, sorted by path; a summary on stderr
//   pnpm manifest -- --paths → paths only
//
// Ignored files are never opened (their names are matched first), so a local .env is not read.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const pathsOnly = process.argv.includes('--paths');

/**
 * The subset of .gitignore syntax this repository uses: comments, a trailing `/` (directories only), `*` inside a
 * name, and git's anchoring rule (a pattern with a `/` at the start or in the middle is relative to the root,
 * any other pattern matches a name at every depth). Anything else stops the script instead of being guessed.
 */
const rules = readFileSync(join(ROOT, '.gitignore'), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l !== '' && !l.startsWith('#'))
  .map((line) => {
    if (/[!?[\]\\]|\*\*/.test(line)) throw new Error(`public-manifest: unsupported .gitignore pattern "${line}" — extend scripts/public-manifest.mjs`);
    const dirOnly = line.endsWith('/');
    const body = line.replace(/\/$/, '');
    const anchored = body.includes('/');
    const re = new RegExp(`^${body.replace(/^\//, '').replace(/[.+^${}()|]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
    return { dirOnly, anchored, re };
  });

const ignored = (name, path, isDir) => name === '.git' || rules.some((r) => (!r.dirOnly || isDir) && r.re.test(r.anchored ? path : name));

const files = [];
(function walk(dir, rel) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const path = rel ? `${rel}/${name}` : name;
    const st = statSync(full);
    if (ignored(name, path, st.isDirectory())) continue;
    if (st.isDirectory()) walk(full, path);
    else if (st.isFile()) files.push({ path, bytes: st.size });
  }
})(ROOT, '');

let total = 0;
for (const f of files) {
  total += f.bytes;
  if (pathsOnly) console.log(f.path);
  else console.log(`${createHash('sha256').update(readFileSync(join(ROOT, f.path))).digest('hex')}\t${f.bytes}\t${f.path}`);
}
console.error(`public-manifest — ${files.length} files, ${(total / 1_048_576).toFixed(1)} MiB`);
