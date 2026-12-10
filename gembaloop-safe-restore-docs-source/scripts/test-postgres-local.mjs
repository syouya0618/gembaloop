// Runs the integration + contract suites against a REAL PostgreSQL started from local binaries
// (initdb / pg_ctl on PATH) in a throw-away directory. Nothing outside the temp dir is touched and
// no existing server is contacted: both clusters are created here and listen on 127.0.0.1 only.
//
// Two independent clusters are started:
//   source  — every test database lives here                         (GL_TEST_DATABASE_URL)
//   restore — the backup test restores into this one and compares
//             data, catalog permissions and per-user visibility      (GL_TEST_DATABASE_URL_RESTORE)
// Usage: pnpm test:postgres:local [-- <vitest args>]
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function need(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(`[test:postgres] "${bin}" not found on PATH. Install PostgreSQL (>= 15) or set GL_TEST_DATABASE_URL and run "pnpm test".`);
    process.exit(2);
  }
  return r.stdout.trim();
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

console.log(`[test:postgres] ${need('initdb')} / ${need('pg_ctl')}`);
const dir = mkdtempSync(join(tmpdir(), 'gl-pg-'));
const started = [];

/** initdb + start one cluster under the temp dir. Each cluster gets its own data directory, port and superuser password. */
async function startCluster(name) {
  const data = join(dir, name);
  const pwFile = join(dir, `${name}.pw`);
  const password = randomBytes(12).toString('hex'); // lives only for this run, inside the temp dir
  writeFileSync(pwFile, password, { mode: 0o600 });
  const init = spawnSync('initdb', ['-D', data, '-U', 'postgres', '--auth=scram-sha-256', `--pwfile=${pwFile}`, '-E', 'UTF8', '--locale=C'], { encoding: 'utf8' });
  if (init.status !== 0) {
    console.error(`[test:postgres] initdb (${name}) failed:\n${(init.stdout + init.stderr).split('\n').slice(-8).join('\n')}`);
    console.error('[test:postgres] (a restricted sandbox that forbids System V shared memory cannot run PostgreSQL; run this on a normal shell)');
    return null;
  }
  const port = await freePort();
  execFileSync('pg_ctl', ['-D', data, '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off -c max_connections=80`, '-l', join(dir, `${name}.log`), '-w', 'start'], { stdio: 'inherit' });
  started.push(data);
  console.log(`[test:postgres] cluster "${name}" is up on 127.0.0.1:${port}`);
  return `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
}

let status = 1;
try {
  const source = await startCluster('source');
  const restore = source && (await startCluster('restore'));
  if (!source || !restore) status = 3;
  else {
    const r = spawnSync('pnpm', ['exec', 'vitest', 'run', 'tests/integration', 'tests/contract', ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: { ...process.env, GL_TEST_DATABASE_URL: source, GL_TEST_DATABASE_URL_RESTORE: restore },
    });
    status = r.status ?? 1;
  }
} finally {
  for (const data of started) spawnSync('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
  rmSync(dir, { recursive: true, force: true });
}
process.exit(status);
