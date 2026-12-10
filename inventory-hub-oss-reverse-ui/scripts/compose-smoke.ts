/**
 * Smoke test of the Docker Compose stack (PostgreSQL 17 + app) in a THROWAWAY Compose project, removed at the end.
 *   pnpm smoke:compose
 *
 * What it checks: the image builds, both containers become healthy, the app reports PostgreSQL with no pending
 * migrations and uses the restricted runtime role, the one-time setup code is printed, first-run setup works, data
 * survives `down` + `up` (named volume), sign-in works afterwards, and a backup can be written inside the container.
 *
 * Safety:
 *  - a unique project name (ihoss-verify-<time>) — other Compose projects, containers and volumes are never touched,
 *    nothing is pruned; the clean-up removes only this project's containers, network, volume and locally built image;
 *  - throwaway random passwords in a temporary env file outside the repository (mode 600, deleted at the end);
 *    no .env file is created or read;
 *  - the app is published on 127.0.0.1 only, on a free port; only fictional data is written.
 * Base images pulled by the build (postgres:17-alpine, node:24-bookworm-slim) stay in Docker's image cache.
 */
import { type SpawnSyncOptions, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const project = `ihoss-verify-${stamp}`;
const label = `label=com.docker.compose.project=${project}`;
const checks: { name: string; ok: boolean; note: string }[] = [];
const record = (name: string, ok: boolean, note = "") => {
  checks.push({ name, ok, note });
  console.log(`${ok ? "✓" : "✗"} ${name}${note ? ` — ${note}` : ""}`);
  return ok;
};

function run(cmd: string, args: string[], options: SpawnSyncOptions = {}): { ok: boolean; out: string } {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...options });
  if (r.error) return { ok: false, out: r.error.message };
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const listIds = (kind: "ps" | "volume" | "network" | "image") => {
  const args = kind === "ps" ? ["ps", "-a", "--filter", label, "-q"] : [kind, "ls", "--filter", label, "-q"];
  const ids = run("docker", args).out.split("\n").filter(Boolean);
  // The image Compose builds is named <project>-app; check by name too, in case it carries no project label.
  if (kind === "image")
    ids.push(
      ...run("docker", ["image", "ls", "--filter", `reference=${project}-*`, "-q"])
        .out.split("\n")
        .filter(Boolean),
    );
  return [...new Set(ids)];
};

let interrupted = false;
process.on("SIGINT", () => {
  interrupted = true;
});

const server = run("docker", ["version", "--format", "{{.Server.Version}}"]);
if (!server.ok || !server.out) {
  console.error(`✗ Docker is not reachable: ${server.out}`);
  process.exit(2);
}
console.log(`Docker server ${server.out.split("\n").pop()} · context ${run("docker", ["context", "show"]).out || "?"}`);
console.log(`Compose ${run("docker", ["compose", "version", "--short"]).out}`);
if (listIds("ps").length > 0 || listIds("volume").length > 0) {
  console.error(`✗ A Compose project named ${project} already exists; wait a second and retry.`);
  process.exit(2);
}

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const tmp = mkdtempSync(join(tmpdir(), "ihoss-compose-"));
const envFile = join(tmp, "smoke.env");
writeFileSync(
  envFile,
  [
    `POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`,
    `RUNTIME_DB_PASSWORD=${randomBytes(24).toString("hex")}`,
    `APP_PORT=127.0.0.1:${port}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
// Shell variables win over --env-file in Compose interpolation: drop every variable compose.yml reads (and COMPOSE_*),
// so an exported APP_PORT or password can never change the port binding or reach this throwaway stack.
const COMPOSE_VARS = new Set([
  "APP_PORT",
  "POSTGRES_PASSWORD",
  "RUNTIME_DB_PASSWORD",
  "PUBLIC_ORIGIN",
  "TRUST_PROXY",
  "SESSION_TTL_HOURS",
  "LOG_LEVEL",
]);
const composeEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !COMPOSE_VARS.has(key) && !key.startsWith("COMPOSE_")),
) as NodeJS.ProcessEnv;
const compose = (args: string[], options: SpawnSyncOptions = {}) =>
  run("docker", ["compose", "-p", project, "--env-file", envFile, "-f", "compose.yml", ...args], { env: composeEnv, ...options });
const composeLive = (args: string[]) =>
  spawnSync("docker", ["compose", "-p", project, "--env-file", envFile, "-f", "compose.yml", ...args], {
    stdio: "inherit",
    env: composeEnv,
  }).status === 0;

async function http(path: string, init: RequestInit = {}): Promise<{ status: number; body: unknown; cookie: string | null }> {
  const response = await fetch(`${origin}${path}`, { ...init, signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON
  }
  // Keep only the session cookie (name=value); other cookies (theme, language) are irrelevant here.
  const session = response.headers.getSetCookie().find((c) => c.startsWith("ih_session="));
  return { status: response.status, body, cookie: session ? (session.split(";")[0] ?? null) : null };
}
const post = (path: string, payload: unknown, cookie?: string | null) =>
  http(path, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(payload),
  });

async function healthy(): Promise<boolean> {
  const h = await http("/api/v1/health").catch((error: unknown) => ({ status: 0, body: String(error), cookie: null }));
  const b = h.body as { mode?: string; database?: string; driver?: string; pendingMigrations?: number };
  return record(
    "health: shared mode on PostgreSQL, no pending migrations",
    h.status === 200 && b.mode === "shared" && b.database === "ok" && b.driver === "postgres" && b.pendingMigrations === 0,
    `HTTP ${h.status} ${typeof h.body === "string" ? h.body.slice(0, 120) : JSON.stringify(h.body)}`,
  );
}

const admin = { loginId: "verify-admin", password: randomBytes(12).toString("hex") };
const sessionName = "Compose smoke (fictional)";
console.log(`Project ${project} · app on ${origin}\n`);
try {
  record("compose config", compose(["config", "--quiet"]).ok);
  console.log("▶ docker compose up -d --build --wait (first build takes a few minutes)");
  if (!record("build and start (both containers healthy)", composeLive(["up", "-d", "--build", "--wait", "--wait-timeout", "300"]))) {
    throw new Error("stack did not start");
  }
  await healthy();

  let code = "";
  for (let i = 0; i < 20 && !code; i += 1) {
    const logs = compose(["logs", "--no-log-prefix", "app"]).out;
    code = /^\s+([0-9A-Z]{5}-[0-9A-Z]{5})\s*$/m.exec(logs)?.[1] ?? "";
    if (!code) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  record("setup code printed in the app log", code !== "");

  const setup = await post("/api/v1/setup", {
    setupCode: code,
    workspaceName: "Verify Workshop (fictional)",
    loginId: admin.loginId,
    displayName: "Verify Admin",
    password: admin.password,
    locale: "ja",
  });
  record("first-run setup creates the administrator", setup.status === 200 && Boolean(setup.cookie), `HTTP ${setup.status}`);
  const created = await post("/api/v1/sessions", { name: sessionName, dueDate: null, note: null, prepare: "none" }, setup.cookie);
  record("a count session can be created", created.status === 200, `HTTP ${created.status}`);

  const runtime = compose([
    "exec",
    "-T",
    "db",
    "psql",
    "-U",
    "inventory_owner",
    "-d",
    "inventory",
    "-tAc",
    "SELECT count(*) FROM pg_stat_activity WHERE usename = 'inventory_runtime'",
  ]);
  record("the app connects as the restricted runtime role", runtime.ok && Number(runtime.out) > 0, `connections: ${runtime.out}`);

  const backup = compose(["exec", "-T", "app", "node", "scripts/db-backup.ts"]);
  record("backup inside the container", backup.ok && backup.out.includes("Backup written"), backup.out.split("\n")[0] ?? "");

  console.log("▶ docker compose down (volume kept) and up again");
  const downOk = compose(["down"]).ok;
  record("down keeps the data volume", downOk && listIds("volume").length > 0);
  if (!record("start again", composeLive(["up", "-d", "--wait", "--wait-timeout", "180"]))) throw new Error("restart failed");
  await healthy();
  const info = await http("/api/v1/setup");
  record("setup stays completed after restart", info.status === 200 && (info.body as { needsSetup?: boolean }).needsSetup === false);
  const signIn = await post("/api/v1/auth/login", admin);
  record("the administrator can sign in after restart", signIn.status === 200 && Boolean(signIn.cookie), `HTTP ${signIn.status}`);
  const list = await http("/api/v1/sessions", { headers: signIn.cookie ? { Cookie: signIn.cookie } : {} });
  const names = ((list.body as { sessions?: { name: string }[] }).sessions ?? []).map((s) => s.name);
  record("the count session survived the restart", names.includes(sessionName), `HTTP ${list.status}, ${names.length} session(s)`);
} catch (error) {
  record("run", false, error instanceof Error ? error.message : String(error));
  console.log(compose(["logs", "--no-color", "--tail", "80"]).out);
} finally {
  console.log("\n▶ clean-up: docker compose down -v --rmi local --remove-orphans");
  compose(["down", "-v", "--rmi", "local", "--remove-orphans"]);
  const left = {
    containers: listIds("ps").length,
    volumes: listIds("volume").length,
    networks: listIds("network").length,
    images: listIds("image").length,
  };
  rmSync(tmp, { recursive: true, force: true });
  const cleanupOk = Object.values(left).every((n) => n === 0) && !existsSync(tmp);
  record(
    "clean-up verified (no container, volume, network or image of this project; temp env file deleted)",
    cleanupOk,
    JSON.stringify(left),
  );
  const cached = run("docker", ["image", "ls", "--format", "{{.Repository}}:{{.Tag}}", "--filter", "reference=postgres:17-alpine"]).out;
  const node = run("docker", ["image", "ls", "--format", "{{.Repository}}:{{.Tag}}", "--filter", "reference=node:24-bookworm-slim"]).out;
  console.log(`Base images left in Docker's cache (shared, not removed): ${[cached, node].filter(Boolean).join(", ") || "none"}`);
  console.log("Docker's build cache may keep layers of this build; it is not pruned (that would affect other projects).");
  const pass = checks.every((c) => c.ok) && !interrupted;
  console.log(`\n=== Docker Compose smoke test ===\n${checks.filter((c) => c.ok).length}/${checks.length} checks passed`);
  console.log(`RESULT:  ${pass ? "PASS" : "FAIL"}${interrupted ? " (interrupted)" : ""}`);
  process.exitCode = pass ? 0 : 1;
}
