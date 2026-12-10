/**
 * Runs the full workflow through the production "postgres" driver (node-postgres) against a
 * PostgreSQL engine reached over the real wire protocol (PGlite exposed via pglite-socket).
 * This exercises connection pooling, parameter encoding and result type parsing of the pg
 * driver without needing Docker. A PostgreSQL server run is still recommended in CI.
 */
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PgDatabase } from "../../src/server/db/pg-driver.ts";
import { workflowSuite } from "../db/workflow-suite.ts";

const PORT = 55_000 + Math.floor(Math.random() * 5000);

workflowSuite(async () => {
  const engine = await PGlite.create();
  const server = new PGLiteSocketServer({ db: engine, port: PORT, host: "127.0.0.1", maxConnections: 4 });
  await server.start();
  const url = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`;
  // One pooled connection: PGlite serialises queries, so concurrent transactions must not interleave.
  const db = new PgDatabase({ runtimeUrl: url, ownerUrl: url, maxConnections: 1, statementTimeoutMs: 30_000, connectTimeoutMs: 5_000 });
  return {
    db,
    close: async () => {
      await db.close();
      await server.stop();
      await engine.close();
    },
  };
});
