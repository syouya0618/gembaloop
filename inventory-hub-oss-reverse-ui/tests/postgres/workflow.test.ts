/**
 * The full workflow against a real PostgreSQL server (CI service container).
 * Runs only when PG_TEST_URL points to an EMPTY database, e.g.
 *   PG_TEST_URL=postgres://postgres:postgres@127.0.0.1:5432/inventory_test pnpm test:postgres
 * Optional PG_TEST_RUNTIME_URL: a restricted runtime role (see db/roles/create-runtime-role.sql).
 * Locally without a server this file reports "skipped" — that is NOT a pass.
 */
import { describe, it } from "vitest";
import { PgDatabase } from "../../src/server/db/pg-driver.ts";
import { workflowSuite } from "../db/workflow-suite.ts";

const owner = process.env.PG_TEST_URL;

if (owner) {
  workflowSuite(
    async () => {
      const db = new PgDatabase({
        runtimeUrl: process.env.PG_TEST_RUNTIME_URL ?? owner,
        ownerUrl: owner,
        maxConnections: 5,
        statementTimeoutMs: 30_000,
        connectTimeoutMs: 5_000,
      });
      return { db, close: () => db.close() };
    },
    { serverLocks: true },
  );
} else {
  describe("PostgreSQL server workflow", () => {
    it.skip("requires PG_TEST_URL (runs in CI with a postgres:17 service)", () => undefined);
  });
}
