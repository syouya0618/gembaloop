/**
 * CI check of a pull request description: the Demo section must say whether the browser demo was updated, or why not.
 *   PR_BODY="$(cat body.md)" node scripts/check-pr-body.ts
 * In GitHub Actions the description arrives through the environment (never interpolated into the shell command).
 */
import { checkDemoSection } from "./pr-body.ts";

const problems = checkDemoSection(process.env.PR_BODY);
for (const p of problems) console.error(`✗ ${p}`);
if (problems.length === 0) console.log("✓ The Demo section of the pull request description is filled in.");
process.exit(problems.length === 0 ? 0 : 1);
