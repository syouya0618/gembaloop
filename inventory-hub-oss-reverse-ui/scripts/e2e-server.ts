/**
 * Starts the built app on a brand-new embedded database for the Playwright end-to-end tests.
 * The one-time setup code is written to .local/e2e/setup-code.txt (SETUP_CODE_FILE) so the tests
 * can complete the first-run setup like a real operator reading the server log.
 * The temporary database and the setup-code file are deleted when the server stops
 * (set E2E_KEEP_DB=1 to keep them for debugging).
 */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(".local", "e2e");
mkdirSync(root, { recursive: true });
const runDir = join(root, `run-${Date.now()}`);
const setupCodeFile = join(root, "setup-code.txt");
rmSync(setupCodeFile, { force: true });

const child = spawn(
  process.execPath,
  [resolve("node_modules/next/dist/bin/next"), "start", "-p", process.env.E2E_PORT ?? "3210", "-H", "127.0.0.1"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: `pglite:${join(runDir, "db")}`,
      SETUP_CODE_FILE: setupCodeFile,
      NEXT_TELEMETRY_DISABLED: "1",
      LOG_LEVEL: "warn",
    },
  },
);

function cleanUp(): void {
  if (process.env.E2E_KEEP_DB === "1") {
    console.log(`[e2e-server] kept ${runDir}`);
    return;
  }
  rmSync(runDir, { recursive: true, force: true });
  rmSync(setupCodeFile, { force: true });
  console.log("[e2e-server] temporary database removed");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  cleanUp();
  process.exit(code ?? 0);
});
