import { expect, it } from "vitest";
import { freezeLocationEvidence, verifyLocationEvidence } from "../../src/server/services/export-integrity.ts";

it("pins planned-location evidence to the exact final snapshot and index order", () => {
  const sha = "a".repeat(64);
  const warehouse = "5a901a71-a6a4-4f13-ab3b-97bffd9e78c1";
  const e = freezeLocationEvidence(sha, [warehouse, null]);
  expect(verifyLocationEvidence(e, sha, 2)).toEqual([warehouse, null]);
  expect(verifyLocationEvidence(null, sha, 2)).toBeNull();
  expect(freezeLocationEvidence(sha, [null, null])).toBeNull();
  expect(() => verifyLocationEvidence(e, "b".repeat(64), 2)).toThrow();
  expect(() => verifyLocationEvidence(e, sha, 1)).toThrow();
  expect(() => verifyLocationEvidence({ ...e, locations: [null, warehouse] }, sha, 2)).toThrow();
});
