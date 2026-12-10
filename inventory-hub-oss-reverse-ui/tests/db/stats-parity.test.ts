import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeStats } from "../../src/domain/stats.ts";
import { asOwner, inRequest } from "../../src/server/db/context.ts";
import type { Database } from "../../src/server/db/types.ts";
import { loadMe } from "../../src/server/services/common.ts";
import { listDuplicates } from "../../src/server/services/duplicates.ts";
import { listLines } from "../../src/server/services/lines.ts";
import { getStats } from "../../src/server/services/sessions.ts";
import { addLine, as, createSession, createTestDb, createUser, type TestUser } from "./helpers.ts";

let db: Database;
let admin: TestUser;

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin");
});
afterAll(async () => db.close());

describe("dashboard statistics", () => {
  it("are identical in SQL (server) and TypeScript (browser demo)", async () => {
    const sessionId = await createSession(db, admin, "Parity");
    const rows: [string, number | null, string | null, string | null, "planned" | "manual"][] = [
      ["A-1", null, "A-01", "Parts", "planned"],
      ["A-1", 4, "A-02", "Parts", "planned"],
      ["B-2", 0, "A-01", null, "planned"],
      ["C-3", 7, null, "Tools", "manual"],
      ["ｃ-3", null, "B-01", "Tools", "manual"],
    ];
    for (const [sku, quantity, location] of rows) await addLine(db, admin, sessionId, { sku, quantity, location });
    await as(db, admin, async (sql) => {
      for (const [sku, , location, category] of rows) {
        await sql.query("UPDATE count_lines SET category = $3 WHERE session_id = $1 AND sku = $2 AND location IS NOT DISTINCT FROM $4", [
          sessionId,
          sku,
          category,
          location,
        ]);
      }
    });
    // "origin" is immutable for everyone; only maintenance mode (owner, used by restore) may set it.
    await asOwner(
      db,
      (sql) => sql.query("UPDATE count_lines SET origin = 'planned' WHERE session_id = $1 AND sku IN ('A-1', 'B-2')", [sessionId]),
      { maintenance: true },
    );
    const result = await inRequest(db, { sessionToken: admin.token, requestId: randomUUID() }, async (sql) => {
      const me = await loadMe(sql);
      const ctx = { sql, me, requestId: "t" };
      const server = await getStats(ctx, sessionId);
      const lines = (await listLines(ctx, sessionId, { state: "all", page: 1, pageSize: 200 })).items;
      const groups = await listDuplicates(ctx, sessionId);
      return { server, lines, groups };
    });
    const browser = computeStats(result.lines, {
      groups: result.groups.length,
      unreviewed: result.groups.filter((g) => !g.reviewed).length,
    });
    expect(result.server).toEqual(browser);
    expect(result.server).toMatchObject({
      total: 5,
      counted: 3,
      pending: 2,
      plannedTotal: 3,
      plannedCounted: 2,
      progressPercent: 66,
      duplicateGroups: 2,
    });
  });
});
