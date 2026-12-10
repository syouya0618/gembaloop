import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkDemoSection } from "../../scripts/pr-body.ts";

const template = readFileSync(".github/pull_request_template.md", "utf8");
const tick = (body: string, label: string) => body.replace(`- [ ] ${label}`, `- [x] ${label}`);

describe("pull request Demo section", () => {
  it("refuses the untouched template, an empty description and a removed section", () => {
    expect(checkDemoSection(template)).toEqual([expect.stringContaining("Tick exactly one box in the Demo section (now 0)")]);
    expect(checkDemoSection("")).toEqual([expect.stringContaining("empty")]);
    expect(checkDemoSection(null)).toEqual([expect.stringContaining("empty")]);
    expect(checkDemoSection("## What changes\n\nFix a typo.")).toEqual([expect.stringContaining("missing")]);
  });

  it("accepts the demo-updated box", () => {
    expect(checkDemoSection(tick(template, "The demo is updated"))).toEqual([]);
    expect(checkDemoSection(tick(template, "The demo is updated").replace("[x]", "[X]"))).toEqual([]);
  });

  it("accepts 'not applicable' only with a reason on the same line", () => {
    const na = tick(template, "Not applicable");
    expect(checkDemoSection(na)).toEqual([expect.stringContaining("needs a reason")]);
    expect(checkDemoSection(na.replace("reason:", "reason: ...")).length).toBe(1);
    expect(checkDemoSection(na.replace("reason:", "reason: documentation only"))).toEqual([]);
    expect(checkDemoSection(na.replace("reason:", "reason: CI の設定だけ"))).toEqual([]);
  });

  it("refuses both boxes ticked, and ignores boxes hidden in comments", () => {
    const both = tick(tick(template, "The demo is updated"), "Not applicable").replace("reason:", "reason: docs only");
    expect(checkDemoSection(both)).toEqual([expect.stringContaining("Tick exactly one box in the Demo section (now 2)")]);
    const hidden = `${template}\n<!--\n- [x] The demo is updated in this pull request.\n-->`;
    expect(checkDemoSection(hidden)).toEqual([expect.stringContaining("Tick exactly one box in the Demo section (now 0)")]);
  });
});
