/**
 * Keeps documentation honest:
 *  - every relative link and image in *.md files points to an existing file (also HTML <img src> / <source srcset>)
 *  - SVG images under docs/ are self-contained and inert (no script, handlers or external references), labelled, small
 *  - every `pnpm <script>` mentioned exists in package.json
 *  - every configuration variable mentioned in docs exists in env.example, and every variable in
 *    env.example is documented in docs/deployment/configuration.md
 *   pnpm check:docs
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = process.cwd();
const SKIP = new Set([
  "node_modules",
  ".next",
  ".local",
  ".claude",
  ".playwright-mcp",
  ".build",
  "data",
  "backups",
  "test-results",
  "playwright-report",
  ".git",
]);
const files: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".md")) files.push(p);
  }
};
walk(root);

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
const PNPM_BUILTINS = new Set([
  "install",
  "i",
  "add",
  "exec",
  "dlx",
  "run",
  "build",
  "start",
  "test",
  "dev",
  "licenses",
  "--version",
  "-v",
  "prune",
  "approve-builds",
]);
const envExample = readFileSync(join(root, "env.example"), "utf8");
const envVars = new Set([...envExample.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1] as string));
/** Variables that are intentionally not part of env.example (tests, CI, tooling). */
const NOT_APP_CONFIG = new Set([
  "NODE_ENV",
  "CI",
  "PG_TEST_URL",
  "PG_TEST_RUNTIME_URL",
  "E2E_PORT",
  "E2E_BROWSER_CHANNEL",
  "E2E_KEEP_DB",
  "PAGES_BASE",
  "PAGES_PORT",
  "PG_BIN",
  "DENYLIST_FILE",
  "PR_BODY",
  "NEXT_TELEMETRY_DISABLED",
  "PORT",
  "POSTGRES_DB",
  "POSTGRES_USER",
  "PLAYWRIGHT_BROWSERS_PATH",
  "PGPASSWORD",
  "HOME",
  "PATH",
]);
const problems: string[] = [];

for (const file of files) {
  const rel = relative(root, file);
  const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, (block) => block.replace(/\]\(/g, "] ("));
  for (const m of text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = m[1] as string;
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const path = resolve(dirname(file), decodeURIComponent(target.split("#")[0] as string));
    if (!existsSync(path)) problems.push(`${rel}: broken link → ${target}`);
  }
  // HTML images in Markdown (<img src>, <source srcset>, used for theme-aware README pictures): GitHub renders them,
  // so a wrong path is a broken image even though the Markdown link check above never sees it.
  const prose = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
  for (const m of prose.matchAll(/\b(?:src|srcset)="([^"]+)"/g)) {
    for (const candidate of (m[1] as string).split(",")) {
      const target = candidate.trim().split(/\s+/)[0] ?? "";
      if (!target || /^(https?:|data:|#)/.test(target)) continue;
      const path = resolve(dirname(file), decodeURIComponent(target.split("#")[0] as string));
      if (!existsSync(path)) problems.push(`${rel}: broken image → ${target}`);
    }
  }
  const raw = readFileSync(file, "utf8");
  for (const m of raw.matchAll(/\bpnpm\s+([a-z][\w:-]*)/g)) {
    const script = m[1] as string;
    if (!PNPM_BUILTINS.has(script) && !pkg.scripts[script]) problems.push(`${rel}: unknown script "pnpm ${script}"`);
  }
  for (const m of raw.matchAll(/`([A-Z][A-Z0-9]*_[A-Z0-9_]+)`/g)) {
    const name = m[1] as string;
    if (!envVars.has(name) && !NOT_APP_CONFIG.has(name)) problems.push(`${rel}: \`${name}\` is not in env.example`);
  }
}

// Documentation paths mentioned in source code, styles, UI text and scripts must exist too (they are shown to users
// in messages and comments, and are not covered by the Markdown link check above).
const sourceFiles: string[] = [];
const walkSource = (dir: string) => {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkSource(p);
    else if (/\.(ts|tsx|css|sql|sh|yml)$/.test(name)) sourceFiles.push(p);
  }
};
for (const dir of ["src", "scripts", "db", ".github"]) if (existsSync(join(root, dir))) walkSource(join(root, dir));
for (const file of sourceFiles) {
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/\bdocs\/[A-Za-z0-9_/.-]+\.md\b/g)) {
    if (!existsSync(join(root, m[0]))) problems.push(`${relative(root, file)}: missing document ${m[0]}`);
  }
}

// SVG images under docs/ are shown on GitHub and on any site that copies the README. They must be self-contained and
// harmless: no script, no event handlers, no external references (fonts, images, styles), a title and a description
// for screen readers, and a small size.
const SVG_MAX_BYTES = 40_000;
const SVG_FORBIDDEN =
  /<script|<foreignObject|<iframe|<image\b|\son[a-z]+\s*=|javascript:|@import|@font-face|(?:href|src)\s*=\s*["'](?!#)|url\(\s*["']?(?!#)/i;
const svgFiles: string[] = [];
const walkSvg = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkSvg(p);
    else if (name.endsWith(".svg")) svgFiles.push(p);
  }
};
if (existsSync(join(root, "docs"))) walkSvg(join(root, "docs"));
for (const file of svgFiles) {
  const rel = relative(root, file);
  const svg = readFileSync(file, "utf8");
  if (statSync(file).size > SVG_MAX_BYTES) problems.push(`${rel}: larger than ${SVG_MAX_BYTES} bytes`);
  const bad = SVG_FORBIDDEN.exec(svg);
  if (bad) problems.push(`${rel}: not self-contained or not inert ("${bad[0].trim()}")`);
  if (!/<title[\s>]/.test(svg) || !/<desc[\s>]/.test(svg) || !/role="img"/.test(svg))
    problems.push(`${rel}: needs role="img", <title> and <desc> for screen readers`);
}

const configDoc = join(root, "docs/deployment/configuration.md");
if (!existsSync(configDoc)) problems.push("docs/deployment/configuration.md is missing");
else {
  const doc = readFileSync(configDoc, "utf8");
  for (const name of envVars)
    if (!doc.includes(name)) problems.push(`docs/deployment/configuration.md: ${name} (from env.example) is not documented`);
}

console.log(`${files.length} Markdown files and ${svgFiles.length} SVG images checked.`);
for (const p of problems) console.log(`✗ ${p}`);
if (problems.length === 0) console.log("✓ Links, images, scripts and configuration names are consistent.");
process.exit(problems.length === 0 ? 0 : 1);
