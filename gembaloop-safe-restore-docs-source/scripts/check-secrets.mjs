// Fails when something that looks like a real secret or a private environment file is present in the source tree.
// Heuristic by design (no network, no git needed). Synthetic values used by tests are allow-listed explicitly below.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', '.pnpm-store', '.build', '.playwright', '.playwright-mcp', 'test-results', 'playwright-report', 'data', 'backups', 'coverage', '.claude', '.agent-state', '.private']);
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|md|yml|yaml|sh|sql|css|html|txt|example|env)$|^(Dockerfile|LICENSE|\.gitignore|\.dockerignore)$/;

const RULES = [
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'GembaLoop API token', re: /\bgl[pk]_[A-Za-z0-9_-]{43}\b/ },
  { name: 'URL with embedded password', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"`<>]+:(?!<|\$|\.\.\.|…|password@|pass@)[^\s/@'"`<>]{6,}@[^\s'"`]+/i },
  { name: 'assigned secret value', re: /\b(?:GL_SECRET_KEY|GL_DB_OWNER_PASSWORD|GL_DB_APP_PASSWORD|[A-Z_]*(?:API_KEY|SECRET|TOKEN|PASSWORD))\s*=\s*['"]?[A-Za-z0-9+/_-]{24,}/ },
];

// Deliberately public, synthetic values (tests, demo, docs). Anything else that matches is a finding.
const ALLOW = [
  'test-only-secret-key-material-0123456789abcdef',
  'dev-only-insecure-key-do-not-use-in-production-0000',
  'demo-only-key-material-not-a-secret-000000',
  'postgres://postgres:${password}@127.0.0.1',
  'local-test-only',
  'postgres://postgres:ci-only@localhost', // throw-away service container in .github/workflows/ci.yml
];

const findings = [];
const ignoreLines = existsSync(join(ROOT, '.gitignore')) ? readFileSync(join(ROOT, '.gitignore'), 'utf8').split('\n').map((l) => l.trim()) : [];
const envIgnored = ignoreLines.includes('.env') && ignoreLines.includes('.env.*');
if (!envIgnored) findings.push('.gitignore: must ignore ".env" and ".env.*"');
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(ROOT, full);
    if (/^\.env(\..*)?$/.test(name)) {
      // A local .env is how the installation guide tells operators to configure the stack. It is never opened here
      // (not even stat'ed). It only is a finding when .gitignore would let it be committed.
      if (!envIgnored) findings.push(`${rel}: environment file present and NOT covered by .gitignore`);
      continue;
    }
    const st = statSync(full);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full);
      continue;
    }
    if (!TEXT.test(name) || st.size > 2_000_000) continue;
    const lines = readFileSync(full, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (ALLOW.some((a) => line.includes(a))) return;
      for (const rule of RULES) if (rule.re.test(line)) findings.push(`${rel}:${i + 1}: ${rule.name}`);
    });
  }
}
walk(ROOT);

if (findings.length > 0) {
  console.error(`check:secrets — ${findings.length} finding(s):\n` + findings.map((f) => `  ${f}`).join('\n'));
  process.exit(1);
}
console.log('check:secrets — clean');
