/**
 * Loads FICTIONAL sample master data (categories, locations, units, items) for evaluating the
 * shared mode. Refuses to run when the database already has items or count sessions, so sample
 * data is never mixed into real data.   pnpm db:seed-sample -- --confirm [--locale en]
 * (The browser demo at /demo does not need this; it keeps its own data in the browser.)
 */
import { asOwner } from "../src/server/db/context.ts";
import { migrate } from "../src/server/db/migrate.ts";
import { arg, fail, flag, openOwnerDb } from "./_cli.ts";

if (!flag("confirm")) fail("Add --confirm. Only fictional sample data is inserted, and only into an empty database.");
const en = arg("locale") === "en";
const categories = en ? ["Finished goods", "Work in progress", "Supplies", "Materials"] : ["完成品", "仕掛品", "貯蔵品", "材料"];
const locations = ["A-01", "A-02", "A-03", "B-01", "B-02", "C-01"];
const units = en ? ["pcs", "sheets", "boxes", "kg"] : ["個", "枚", "箱", "kg"];
const items: [string, string, number, number, number][] = [
  ["SAMPLE-1001", en ? "Sample bracket" : "サンプル ブラケット", 0, 0, 0],
  ["SAMPLE-1002", en ? "Sample panel" : "サンプル パネル", 1, 1, 0],
  ["SAMPLE-2001", en ? "Sample bolt M8" : "サンプル ボルト M8", 2, 3, 0],
  ["SAMPLE-2002", en ? "Sample washer M8" : "サンプル ワッシャー M8", 2, 4, 0],
  ["SAMPLE-3001", en ? "Sample sheet 2mm" : "サンプル 板 2mm", 3, 5, 1],
];

const db = await openOwnerDb();
try {
  await migrate(db);
  await asOwner(db, async (sql) => {
    const used = await sql.query<{ n: number }>("SELECT (SELECT count(*) FROM items) + (SELECT count(*) FROM count_sessions) AS n");
    if (Number(used.rows[0]?.n ?? 0) > 0)
      fail("The database already contains items or count sessions. Sample data is only loaded into an empty database.");
    const ids = async (table: string, names: string[]) => {
      const out: string[] = [];
      for (const [i, name] of names.entries()) {
        const r = await sql.query<{ id: string }>(`INSERT INTO ${table} (name, sort_order) VALUES ($1, $2) RETURNING id`, [
          name,
          (i + 1) * 10,
        ]);
        out.push(r.rows[0]?.id as string);
      }
      return out;
    };
    const cat = await ids("categories", categories);
    const loc = await ids("locations", locations);
    await ids("units", units);
    for (const [i, [sku, name, c, l, u]] of items.entries()) {
      await sql.query(
        "INSERT INTO items (sku, sku_key, name, unit, category_id, location_id, sort_order) VALUES ($1, '', $2, $3, $4, $5, $6)",
        [sku, name, units[u], cat[c], loc[l], (i + 1) * 10],
      );
    }
    await sql.query("SELECT ih_audit('sample.seed', NULL, NULL, NULL, $1::jsonb, 'cli')", [JSON.stringify({ items: items.length })]);
  });
  console.log(
    `✓ Loaded fictional sample data: ${categories.length} categories, ${locations.length} locations, ${units.length} units, ${items.length} items.`,
  );
} finally {
  await db.close();
}
