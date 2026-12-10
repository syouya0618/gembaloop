/**
 * Scans the repository for things that must never be published: private keys, API tokens,
 * connection strings with real passwords, committed .env files, personal absolute paths and e-mail addresses,
 * text metadata embedded in PNG images, very large files, and (optionally) organisation specific words from
 * deny-lists kept OUTSIDE the repository.
 *   pnpm check:secrets
 *   DENYLIST_FILE=/path/outside/repo/denylist.txt pnpm check:secrets        (several files: separate with ":")
 *   pnpm check:secrets -- --files-from <list>    scan exactly the files named in <list> (one relative path per line),
 *                                                e.g. the allow-list of files to be published
 * Findings are reported with file and line, never with the matched value or deny-list term.
 * A line can be exempted with the comment marker "secret-scan:allow" (use sparingly, review in PRs).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, join, relative } from "node:path";

const root = process.cwd();
const SKIP_DIRS = new Set([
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
  "coverage",
  ".git",
  "vendor",
]);
const BINARY = /\.(png|jpe?g|gif|webp|ico|wasm|pdf|zip|gz|woff2?)$/i;
const MAX_BYTES = 2_000_000;

const RULES: { name: string; pattern: RegExp }[] = [
  { name: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "AWS access key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "GitHub token", pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: "Slack token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: "Stripe live key", pattern: /\b[rs]k_live_[0-9a-zA-Z]{20,}/ },
  { name: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Supabase secret key", pattern: /\bsb_secret_[A-Za-z0-9_-]{10,}/ },
  { name: "JSON web token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: "Resend API key", pattern: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/ },
];
/** Placeholder passwords that may appear in documentation and examples. */
const PLACEHOLDER = /^(CHANGE_ME[\w-]*|REPLACE[\w-]*|postgres|password|\$\{[A-Za-z_][\w.]*\}|runtime_ci_password|x+|\*+|<[^>]+>)$/;
/** Home folders that identify a person (/Users/<name>/, /home/<name>/, C:\Users\<name>\); generic names are fine. */
const HOME_PATH = /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)([A-Za-z0-9._-]+)/g;
const GENERIC_HOME = new Set(["you", "your-name", "user", "username", "runner", "node", "me", "example", "name"]);
/** E-mail addresses outside documentation domains and GitHub no-reply addresses. */
const EMAIL = /\b[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})\b/g;
const ALLOWED_EMAIL_DOMAIN = /(^|\.)(example\.(com|org|net)|internal|invalid|test|localhost|users\.noreply\.github\.com)$/i;
/** PNG chunks that can carry text (software names, user names, paths, EXIF). */
const PNG_TEXT_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf"]);

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) walk(path, out);
    else out.push(path);
  }
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

const findings: string[] = [];
const filesFrom = argValue("--files-from");
const files: string[] = [];
if (filesFrom) {
  const listed = readFileSync(filesFrom, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  for (const rel of listed) {
    if (existsSync(join(root, rel))) files.push(join(root, rel));
    else findings.push(`${rel}: listed but missing`);
  }
} else {
  walk(root, files);
}

const denyTerms = (() => {
  const setting = process.env.DENYLIST_FILE;
  if (!setting) return [];
  const terms: string[] = [];
  for (const file of setting.split(delimiter).filter(Boolean)) {
    if (relative(root, file).split("/")[0] !== "..") {
      console.error("✗ DENYLIST_FILE must live outside the repository (otherwise the list itself would be published).");
      process.exit(2);
    }
    terms.push(
      ...readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
        .map((l) => l.toLowerCase()),
    );
  }
  return terms;
})();

function pngTextChunks(buffer: Buffer): string[] {
  const found: string[] = [];
  let offset = 8; // PNG signature
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    if (PNG_TEXT_CHUNKS.has(type)) found.push(type);
    if (type === "IEND") break;
    offset += 12 + length;
  }
  return found;
}

for (const file of files) {
  const rel = relative(root, file);
  const base = rel.split("/").pop() ?? "";
  const size = statSync(file).size;
  if (size > MAX_BYTES) findings.push(`${rel}: larger than ${MAX_BYTES} bytes — check that it belongs in the repository`);
  if (/^\.env(\..+)?$/.test(base) && base !== ".env.example") findings.push(`${rel}: environment file must not be committed`);
  if (BINARY.test(base)) {
    if (/\.png$/i.test(base)) {
      const chunks = pngTextChunks(readFileSync(file));
      if (chunks.length > 0) findings.push(`${rel}: PNG carries text metadata (${chunks.join(", ")}) — strip it`);
    }
    continue;
  }
  if (size > MAX_BYTES) continue;
  const text = readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes("secret-scan:allow")) return;
    for (const rule of RULES) if (rule.pattern.test(line)) findings.push(`${rel}:${i + 1}: ${rule.name}`);
    for (const m of line.matchAll(/postgres(?:ql)?:\/\/[^:\s/@]+:([^@\s]+)@/g)) {
      if (!PLACEHOLDER.test(m[1] ?? "")) findings.push(`${rel}:${i + 1}: connection string with a non-placeholder password`);
    }
    for (const m of line.matchAll(HOME_PATH)) {
      if (!GENERIC_HOME.has((m[1] ?? "").toLowerCase()) && !(m[1] ?? "").startsWith("<"))
        findings.push(`${rel}:${i + 1}: personal home-folder path`);
    }
    for (const m of line.matchAll(EMAIL)) {
      if (!ALLOWED_EMAIL_DOMAIN.test(m[1] ?? "")) findings.push(`${rel}:${i + 1}: e-mail address (use an example.com or no-reply address)`);
    }
    const lower = line.toLowerCase();
    denyTerms.forEach((term, index) => {
      if (lower.includes(term)) findings.push(`${rel}:${i + 1}: deny-list term #${index + 1}`);
    });
  });
}

console.log(
  `${files.length} files scanned${filesFrom ? " (from list)" : ""}${denyTerms.length ? ` (deny-list: ${denyTerms.length} terms)` : ""}.`,
);
for (const f of findings) console.log(`✗ ${f}`);
if (findings.length === 0) console.log("✓ No secrets, personal data or deny-listed terms found.");
process.exit(findings.length === 0 ? 0 : 1);
