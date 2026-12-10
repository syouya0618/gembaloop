import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/client/api.ts";
import { DEMO_SUPPORT, type PortOperation, SERVER_ONLY_FEATURES, serverOnlyOperations } from "../../src/client/demo/capabilities.ts";
import { createDemoPort } from "../../src/client/demo/demo-port.ts";
import { demoSteps } from "../../src/client/demo/guide.ts";
import { createT, hasKey } from "../../src/i18n/index.ts";

describe("demo guide steps", () => {
  it("start with counting while lines are not counted (the seed: 3 not counted, 2 duplicate groups)", () => {
    const steps = demoSteps({ pending: 3, unreviewedDuplicateGroups: 2 }, "active");
    expect(steps.map((s) => [s.key, s.done, s.remaining, s.current])).toEqual([
      ["count", false, 3, true],
      ["duplicates", false, 2, false],
      ["finish", false, null, false],
    ]);
  });

  it("move on to duplicates, then to closing, as the statistics reach zero", () => {
    expect(demoSteps({ pending: 0, unreviewedDuplicateGroups: 1 }, "active").find((s) => s.current)?.key).toBe("duplicates");
    expect(demoSteps({ pending: 0, unreviewedDuplicateGroups: 0 }, "active").find((s) => s.current)?.key).toBe("finish");
    expect(demoSteps({ pending: 0, unreviewedDuplicateGroups: 0 }, "closed").find((s) => s.current)?.key).toBe("finish");
  });

  it("are all done only after the final export", () => {
    expect(demoSteps({ pending: 0, unreviewedDuplicateGroups: 0 }, "closed").every((s) => s.done)).toBe(false);
    expect(demoSteps({ pending: 0, unreviewedDuplicateGroups: 0 }, "exported").every((s) => s.done)).toBe(true);
  });

  it("never point at a step once the count is exported, and still show what was left open", () => {
    const steps = demoSteps({ pending: 2, unreviewedDuplicateGroups: 0 }, "exported");
    expect(steps.some((s) => s.current)).toBe(false);
    expect(steps[0]).toMatchObject({ key: "count", done: false, remaining: 2 });
  });
});

describe("demo capabilities", () => {
  const port = createDemoPort("ja") as unknown as Record<PortOperation, (...args: unknown[]) => Promise<unknown>>;
  const codeOf = async (op: PortOperation): Promise<string | null> => {
    try {
      await port[op]();
      return null;
    } catch (error) {
      return error instanceof ApiError ? error.code : "other_error";
    }
  };

  it("classify every DataPort operation of the demo port", () => {
    const implemented = Object.keys(port)
      .filter((k) => k !== "mode")
      .sort();
    expect(Object.keys(DEMO_SUPPORT).sort()).toEqual(implemented);
  });

  it("refuse exactly the server-only operations with demo_unavailable", async () => {
    for (const op of Object.keys(DEMO_SUPPORT) as PortOperation[]) {
      const code = await codeOf(op);
      if (DEMO_SUPPORT[op] === "server-only") expect(code, op).toBe("demo_unavailable");
      else expect(code, op).not.toBe("demo_unavailable");
    }
  });

  it("list every server-only operation under exactly one visitor-facing feature, with labels in both languages", () => {
    const listed = SERVER_ONLY_FEATURES.flatMap((f) => f.operations);
    expect([...listed].sort()).toEqual(serverOnlyOperations().sort());
    expect(new Set(listed).size).toBe(listed.length);
    const en = createT("en");
    for (const f of SERVER_ONLY_FEATURES) {
      const key = `demoGuide.only_${f.key}`;
      expect(hasKey(key), key).toBe(true);
      expect(en(key), key).not.toBe(key);
    }
  });

  it("have labels for every step in both languages", () => {
    const en = createT("en");
    for (const step of demoSteps({ pending: 1, unreviewedDuplicateGroups: 1 }, "active")) {
      for (const key of [`demoGuide.${step.key}Title`, `demoGuide.${step.key}Body`]) {
        expect(hasKey(key), key).toBe(true);
        expect(en(key), key).not.toBe(key);
      }
    }
  });
});
