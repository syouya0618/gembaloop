/**
 * Runs every quality gate and prints a summary.   pnpm verify [-- --e2e]
 * Gates that cannot run here are reported as NOT RUN with the reason — never as passed.
 */
import { spawnSync } from "node:child_process";

interface Step {
  name: string;
  cmd: string[];
  when?: () => string | null; // returns a reason when the step must not run
}

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const steps: Step[] = [
  { name: "typecheck", cmd: [pnpm, "typecheck"] },
  { name: "lint", cmd: [pnpm, "lint"] },
  { name: "unit + db + pg-wire tests", cmd: [pnpm, "test"] },
  {
    name: "PostgreSQL server tests",
    cmd: [pnpm, "test:postgres"],
    when: () => (process.env.PG_TEST_URL ? null : "PG_TEST_URL not set — run `pnpm test:postgres:local` (throwaway cluster) or CI"),
  },
  { name: "production build", cmd: [pnpm, "build"] },
  { name: "secret scan", cmd: [pnpm, "check:secrets"] },
  { name: "docs check", cmd: [pnpm, "check:docs"] },
  { name: "license check", cmd: [pnpm, "check:licenses"] },
  {
    name: "end-to-end (Playwright)",
    cmd: [pnpm, "exec", "playwright", "test"],
    when: () => (process.argv.includes("--e2e") ? null : "pass --e2e to run (needs Playwright browsers)"),
  },
];

const results: { name: string; status: "PASS" | "FAIL" | "NOT RUN"; seconds: number; note: string }[] = [];
for (const step of steps) {
  const reason = step.when?.() ?? null;
  if (reason) {
    results.push({ name: step.name, status: "NOT RUN", seconds: 0, note: reason });
    continue;
  }
  console.log(`\n▶ ${step.name}: ${step.cmd.join(" ")}`);
  const started = Date.now();
  const r = spawnSync(step.cmd[0] as string, step.cmd.slice(1), {
    stdio: "inherit",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  results.push({
    name: step.name,
    status: r.status === 0 ? "PASS" : "FAIL",
    seconds: Math.round((Date.now() - started) / 1000),
    note: r.status === 0 ? "" : `exit ${r.status ?? r.signal}`,
  });
}

console.log("\n=== Summary ===");
for (const r of results) console.log(`${r.status.padEnd(8)} ${r.name.padEnd(28)} ${r.seconds ? `${r.seconds}s` : ""} ${r.note}`);
const failed = results.filter((r) => r.status === "FAIL").length;
const notRun = results.filter((r) => r.status === "NOT RUN").length;
console.log(
  `\n${failed === 0 ? "All executed gates passed." : `${failed} gate(s) failed.`}${notRun ? ` ${notRun} gate(s) not run (see above).` : ""}`,
);
process.exit(failed === 0 ? 0 : 1);
