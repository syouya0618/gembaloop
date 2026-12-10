/**
 * Rules for the "Demo" section of a pull request description (.github/pull_request_template.md):
 * exactly one of the two boxes is ticked, and "Not applicable" carries a reason.
 * Pure function, so tests/unit/pr-body.test.ts can check it; scripts/check-pr-body.ts runs it in CI.
 */
export const DEMO_UPDATED = "The demo is updated in this pull request";
export const DEMO_NOT_APPLICABLE = "Not applicable";

const CHECKBOX = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/;

export function checkDemoSection(body: string | null | undefined): string[] {
  const text = (body ?? "").replace(/<!--[\s\S]*?-->/g, "");
  if (!text.trim()) return ["The pull request description is empty: use the template and fill in the Demo section."];
  const boxes = text
    .split(/\r?\n/)
    .map((line) => CHECKBOX.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ checked: (m[1] as string).toLowerCase() === "x", label: (m[2] as string).trim() }));
  const updated = boxes.filter((b) => b.label.startsWith(DEMO_UPDATED));
  const notApplicable = boxes.filter((b) => b.label.startsWith(DEMO_NOT_APPLICABLE));
  if (updated.length === 0 || notApplicable.length === 0) {
    return [`The Demo section is missing: keep both boxes "${DEMO_UPDATED}" and "${DEMO_NOT_APPLICABLE} — reason:" from the template.`];
  }
  const ticked = [...updated, ...notApplicable].filter((b) => b.checked);
  if (ticked.length !== 1) return [`Tick exactly one box in the Demo section (now ${ticked.length}).`];
  if (notApplicable.some((b) => b.checked)) {
    const label = (notApplicable.find((b) => b.checked) as { label: string }).label;
    const reason = label
      .slice(DEMO_NOT_APPLICABLE.length)
      .replace(/^[\s—–:-]*reason\s*:/i, "")
      .trim();
    if (reason.replace(/[\s.…_-]/g, "").length < 3) {
      return [`"${DEMO_NOT_APPLICABLE}" needs a reason on the same line, e.g. "— reason: documentation only".`];
    }
  }
  return [];
}
