/**
 * Runs the real-PostgreSQL test suite (`pnpm test:postgres`) against a THROWAWAY local cluster and removes it again.
 *   pnpm test:postgres:local
 *
 * Needs the PostgreSQL server tools (initdb, pg_ctl, psql; version 15 or newer) on PATH, or their folder in PG_BIN.
 * Safety:
 *  - the cluster lives in a new private temporary folder (mode 700) and is deleted at the end;
 *  - TCP is switched off (listen_addresses=''): the server is reachable only through a Unix socket inside that folder,
 *    so it cannot collide with, or be reached instead of, any other PostgreSQL on this machine;
 *  - PG* environment variables of your shell are ignored, so no existing database is ever contacted;
 *  - only fictional test data is written (the same suite as CI).
 * Prints PASS only when every test ran (none skipped), all passed, and the cleanup was verified.
 */
import { type SpawnSyncOptions, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = "54329"; // names the socket file inside the private folder only (TCP is off)
const OWNER = "ih_owner";
const DB = "inventory_test";
const bin = (name: string) => (process.env.PG_BIN ? join(process.env.PG_BIN, name) : name);

/** The caller's environment without PG* variables (PGHOST, PGPASSWORD, …), so nothing points at another server. */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PG")));
  return { ...env, ...extra } as NodeJS.ProcessEnv;
}

function run(cmd: string, args: string[], options: SpawnSyncOptions = {}): { ok: boolean; out: string } {
  const r = spawnSync(cmd, args, { encoding: "utf8", env: cleanEnv(), ...options });
  if (r.error) return { ok: false, out: String(r.error.message) };
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

function step(message: string): void {
  console.log(`▶ ${message}`);
}

let interrupted = false;
process.on("SIGINT", () => {
  interrupted = true;
});

const version = run(bin("initdb"), ["--version"]);
if (!version.ok) {
  console.error("✗ initdb was not found. Install the PostgreSQL server tools or set PG_BIN to their folder.");
  process.exit(2);
}
console.log(`PostgreSQL tools: ${version.out}`);

let base = realpathSync(tmpdir());
if (join(base, "ihoss-pg-XXXXXX", "sock", `.s.PGSQL.${PORT}`).length > 100) base = "/tmp"; // Unix socket path limit
const dir = mkdtempSync(join(base, "ihoss-pg-"));
if (!/^[A-Za-z0-9._/-]+$/.test(dir)) {
  rmSync(dir, { recursive: true, force: true });
  console.error(`✗ Unexpected characters in the temporary path ${dir}; set TMPDIR to a simple path and retry.`);
  process.exit(2);
}
const data = join(dir, "data");
const sock = join(dir, "sock");
const logFile = join(dir, "server.log");
const resultFile = join(dir, "vitest.json");
console.log(`Temporary cluster: ${dir}`);

let testsOk = false;
let summary = "tests did not run";
let started = false;
try {
  step("initdb");
  const init = run(bin("initdb"), [
    "-D",
    data,
    "-U",
    OWNER,
    "--auth-local=trust",
    "--auth-host=reject",
    "-E",
    "UTF8",
    "--locale=C",
    "--no-instructions",
  ]);
  if (!init.ok) throw new Error(`initdb failed:\n${init.out}`);
  mkdirSync(sock, { mode: 0o700 });

  step("start (Unix socket only, no TCP)");
  const options = `-c listen_addresses='' -k ${sock} -p ${PORT} -c unix_socket_permissions=0700 -c fsync=off`;
  const start = run(bin("pg_ctl"), ["-D", data, "-l", logFile, "-w", "-t", "60", "-o", options, "start"]);
  started = true;
  if (!start.ok) throw new Error(`pg_ctl start failed:\n${start.out}\n${existsSync(logFile) ? readFileSync(logFile, "utf8") : ""}`);

  const psql = (database: string, input: string) =>
    run(bin("psql"), ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-h", sock, "-p", PORT, "-U", OWNER, "-d", database], { input });
  step(`create database ${DB}`);
  const created = psql("postgres", `CREATE DATABASE ${DB};`);
  if (!created.ok) throw new Error(`CREATE DATABASE failed:\n${created.out}`);

  step("create the restricted runtime role (db/roles/create-runtime-role.sql)");
  const runtimePassword = randomBytes(24).toString("hex");
  const roleSql = readFileSync("db/roles/create-runtime-role.sql", "utf8").replace("REPLACE_WITH_A_LONG_RANDOM_PASSWORD", runtimePassword);
  const role = psql(DB, roleSql);
  if (!role.ok) throw new Error(`runtime role failed:\n${role.out}`);

  step("pnpm test:postgres (owner for migrations, runtime role for requests)");
  const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const host = sock; // checked above: only [A-Za-z0-9._/-]
  const vitest = spawnSync(
    pnpm,
    ["exec", "vitest", "run", "--project", "postgres", "--reporter=default", "--reporter=json", `--outputFile.json=${resultFile}`],
    {
      stdio: "inherit",
      env: cleanEnv({
        PGPORT: PORT,
        PG_TEST_URL: `postgresql://${OWNER}@/${DB}?host=${host}`,
        PG_TEST_RUNTIME_URL: `postgresql://inventory_runtime:${runtimePassword}@/${DB}?host=${host}`,
      }),
    },
  );
  if (existsSync(resultFile)) {
    const r = JSON.parse(readFileSync(resultFile, "utf8")) as {
      numTotalTests: number;
      numPassedTests: number;
      numFailedTests: number;
      numPendingTests: number;
      numTodoTests: number;
    };
    const skipped = r.numPendingTests + r.numTodoTests;
    summary = `${r.numPassedTests} passed, ${r.numFailedTests} failed, ${skipped} skipped (of ${r.numTotalTests})`;
    testsOk = vitest.status === 0 && r.numFailedTests === 0 && skipped === 0 && r.numPassedTests > 0;
  } else {
    summary = `no result file (vitest exit ${vitest.status ?? vitest.signal})`;
  }
} catch (error) {
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
} finally {
  // Clean-up: stop the server, prove the process is gone, then delete the folder.
  let cleanup = "temporary folder removed";
  let cleanupOk = true;
  const pidFile = join(data, "postmaster.pid");
  const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8").split("\n")[0]) : 0;
  if (started) {
    step("stop the temporary server");
    run(bin("pg_ctl"), ["-D", data, "-m", "fast", "-w", "-t", "60", "stop"]);
  }
  if (pid > 0) {
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    if (alive) {
      cleanupOk = false;
      cleanup = `server process ${pid} is still running — folder ${dir} kept; stop it with: pg_ctl -D ${data} -m fast stop`;
    }
  }
  if (cleanupOk) {
    if (!testsOk && existsSync(logFile)) console.log(`--- server log ---\n${readFileSync(logFile, "utf8").slice(-4000)}`);
    rmSync(dir, { recursive: true, force: true });
    if (existsSync(dir)) {
      cleanupOk = false;
      cleanup = `could not delete ${dir}`;
    } else if (pid > 0) cleanup = `server stopped (pid ${pid} gone), temporary folder removed`;
  }
  console.log("\n=== PostgreSQL server check ===");
  console.log(`Tests:   ${summary}`);
  console.log(`Cleanup: ${cleanup}`);
  const pass = testsOk && cleanupOk && !interrupted;
  console.log(`RESULT:  ${pass ? "PASS" : "FAIL"}${interrupted ? " (interrupted)" : ""}`);
  process.exitCode = pass ? 0 : 1;
}
