import { describe, expect, it } from "vitest";
import { DEFAULT_PAGES_BASE, pagesBase } from "../../static-demo/pages-base.ts";

describe("static demo base path (PAGES_BASE)", () => {
  it("accepts a GitHub Pages repository path and falls back to this repository", () => {
    expect(pagesBase("/inventory-hub-oss/")).toBe("/inventory-hub-oss/");
    expect(pagesBase(" /my-fork.v2/ ")).toBe("/my-fork.v2/");
    expect(pagesBase("/")).toBe("/");
    expect(pagesBase(undefined)).toBe(DEFAULT_PAGES_BASE);
    expect(pagesBase("")).toBe(DEFAULT_PAGES_BASE);
  });

  it("refuses anything that could point the site somewhere else", () => {
    for (const value of [
      "inventory-hub-oss/",
      "/inventory-hub-oss",
      "https://example.com/",
      "//example.com/",
      "/a b/",
      "/a/../b/",
      "/a?x/",
    ]) {
      expect(() => pagesBase(value), value).toThrow(/PAGES_BASE/);
    }
  });
});
