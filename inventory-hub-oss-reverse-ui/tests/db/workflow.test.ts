import { PgliteDatabase } from "../../src/server/db/pglite-driver.ts";
import { workflowSuite } from "./workflow-suite.ts";

workflowSuite(async () => {
  const db = await PgliteDatabase.open("memory");
  return { db, close: () => db.close() };
});
