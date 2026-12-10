import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fixture from "../../contract/fixtures.json";
import { asOwner } from "../../src/server/db/context.ts";
import type { Database } from "../../src/server/db/types.ts";
import { openFactoryGet, rejectMethod } from "../../src/server/open-factory-http.ts";
import { setDbForTesting } from "../../src/server/runtime.ts";
import { createBackup, restoreBackup } from "../../src/server/services/backup.ts";
import { type Ctx, loadMe } from "../../src/server/services/common.ts";
import { createExport, renderExport } from "../../src/server/services/exports.ts";
import { createSession as prepareSession } from "../../src/server/services/sessions.ts";
import { issueCredential, providerRead, type Resource, revokeCredential } from "../../src/server/services/open-factory.ts";
import { addLine, as, createSession, createTestDb, createUser, setSessionStatus, type TestUser } from "./helpers.ts";

const base = "http://127.0.0.1/api/v1/integrations/open-factory/";
async function get(resource: Resource, token?: string, query = "", id?: string) {
  const req = new NextRequest(base + resource + query, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return openFactoryGet(resource)(req, { params: Promise.resolve(id ? { id } : undefined) });
}
describe("Open Factory Link read-only inventory provider", () => {
  let db: Database, admin: TestUser, worker: TestUser, bearer: string, id: string, session: string, location: string;
  function call<T>(user: TestUser, fn: (ctx: Ctx) => Promise<T>) {
    return as(db, user, async (sql) => fn({ sql, me: await loadMe(sql), requestId: "ofl-synthetic" }));
  }
  beforeAll(async () => {
    db = await createTestDb();
    setDbForTesting(db);
    admin = await createUser(db, "admin");
    worker = await createUser(db, "worker");
    const cred = await call(admin, (ctx) => issueCredential(ctx, "test", 1));
    bearer = cred.token;
    session = await createSession(db, admin, "Demo count");
    const [first, second] = fixture.inventory.lines.data;
    await addLine(db, admin, session, { sku: first!.sku, name: first!.name, location: first!.locationLabel, quantity: 0 });
    await addLine(db, admin, session, { sku: second!.sku, name: second!.name, location: second!.locationLabel, quantity: null });
    await as(db, admin, async (sql) => {
      const res = await sql.query<{ id: string }>("INSERT INTO locations(name,is_active) VALUES ($1,false) RETURNING id", [
        first!.locationLabel,
      ]);
      location = res.rows[0]!.id;
      await sql.query("INSERT INTO items(sku,name,unit,location_id,note) VALUES ($1,$2,'pcs',$3,'synthetic hidden field')", [
        first!.sku,
        first!.name,
        location,
      ]);
    });
    await setSessionStatus(db, admin, session, "closed");
    const exported = await call(admin, async (ctx) => {
      const found = await ctx.sql.query<{ version: number }>("SELECT version FROM count_sessions WHERE id=$1", [session]);
      return createExport(ctx, session, { kind: "final", expectedVersion: found.rows[0]!.version });
    });
    id = exported.id;
  });
  afterAll(async () => {
    setDbForTesting(undefined);
    await db?.close();
  });
  it("pins the contract and fixtures byte-for-byte to the kit", () => {
    for (const [name, sha] of [
      ["open-factory-link-v1.md", "a97fe04ad5590cefaeaa75706771f0374a316dec1dfa937dede52a1738fd3e61"],
      ["fixtures.json", "1c0cc2f7dc9187a9e972ba3213af8070be2c8fd27851481895e0c15c1228d42b"],
    ]) {
      expect(
        createHash("sha256")
          .update(readFileSync(`contract/${name}`))
          .digest("hex"),
      ).toBe(sha);
    }
  });
  it("advertises only inventory:read; all five routes require a dedicated credential", async () => {
    for (const route of ["capabilities", "locations", "items", "snapshots", "lines"] as const) {
      for (const bad of [undefined, admin.token, "invalid"]) expect((await get(route, bad, "", id)).status).toBe(401);
    }
    const changed = bearer.slice(0, -1) + (bearer.endsWith("A") ? "B" : "A");
    expect((await get("capabilities", changed)).status).toBe(401);
    const response = await get("capabilities", bearer);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { data } = await response.json();
    expect(data).toEqual({ ...fixture.inventory.capabilities.data, instanceId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(await (await get("capabilities", bearer)).json()).toEqual({ data });
  });
  it("keeps the installation identity across a logical restore and requires a new credential", async () => {
    const backup = await createBackup(db);
    const destination = await createTestDb();
    try {
      const identity = (await (await get("capabilities", bearer)).json()).data.instanceId;
      expect(backup.tables.workspace[0]?.ofl_instance_id).toBe(identity);
      expect(backup.tables).not.toHaveProperty("ofl_credentials");
      expect(JSON.stringify(backup)).not.toContain(bearer);
      await restoreBackup(destination, backup);
      const stored = await asOwner(destination, (sql) => sql.query("SELECT ofl_instance_id FROM workspace"));
      expect(stored.rows).toEqual([{ ofl_instance_id: identity }]);
      await expect(providerRead(destination, bearer, "capabilities", new URLSearchParams())).rejects.toMatchObject({ status: 401 });
    } finally {
      await destination.close();
    }
  });
  it("returns only the enumerated fields; paginates stable frozen rows preserving zero and null", async () => {
    const places = await (await get("locations", bearer)).json();
    const place = places.data.find((p: { id: string }) => p.id === location);
    expect(place).toEqual({ id: location, name: fixture.inventory.locations.data[0]!.name, active: false });
    const catalog = await (await get("items", bearer)).json();
    expect(catalog.data.find((x: { sku: string }) => x.sku === "GL-001")).toEqual({
      ...fixture.inventory.items.data[0],
      id: expect.any(String),
      locationId: location,
    });
    const heads = await (await get("snapshots", bearer)).json();
    expect(heads.data).toEqual([
      { id, sessionId: session, name: "Demo count", closedAt: expect.any(String), exportedAt: expect.any(String) },
    ]);
    const before = await as(db, admin, (sql) => sql.query("SELECT snapshot,snapshot_sha256 FROM export_records WHERE id=$1", [id]));
    for (const [i, row] of fixture.inventory.lines.data.entries()) {
      const result = await (await get("lines", bearer, `?page=${i + 1}&pageSize=1`, id)).json();
      expect(result).toEqual({
        page: i + 1,
        pageSize: 1,
        total: 2,
        data: [{ ...row, id: `${id}:${i + 1}`, itemId: null, locationId: null }],
      });
    }
    expect(await (await get("lines", bearer, "?page=3&pageSize=1", id)).json()).toEqual({ page: 3, pageSize: 1, total: 2, data: [] });
    expect((await as(db, admin, (sql) => sql.query("SELECT snapshot,snapshot_sha256 FROM export_records WHERE id=$1", [id]))).rows).toEqual(
      before.rows,
    );
    expect((await get("items", bearer, "?pageSize=101")).status).toBe(400);
    expect((await get("items", bearer, "?page=2&page=3")).status).toBe(400);
  });
  it("excludes drafts and soft-deleted finals from list and direct reads", async () => {
    const other = await createSession(db, admin, "Non-public draft");
    const draft = await call(admin, (ctx) => createExport(ctx, other, { kind: "draft", expectedVersion: 1 }));
    expect((await get("lines", bearer, "", draft.id)).status).toBe(404);
    await as(db, admin, (sql) => sql.query("UPDATE count_sessions SET deleted_at=now(),delete_reason='synthetic' WHERE id=$1", [session]));
    try {
      expect((await (await get("snapshots", bearer)).json()).total).toBe(0);
      expect((await get("lines", bearer, "", id)).status).toBe(404);
    } finally {
      await as(db, admin, (sql) => sql.query("UPDATE count_sessions SET deleted_at=NULL,delete_reason=NULL WHERE id=$1", [session]));
    }
  });
  it("refuses a final with a mismatched digest without disclosing any fields", async () => {
    const other = await createSession(db, admin, "Integrity control");
    await setSessionStatus(db, admin, other, "closed");
    const bad = await as(db, admin, (sql) =>
      sql.query<{ id: string }>(
        "INSERT INTO export_records(session_id,kind,schema_version,row_count,snapshot,snapshot_sha256,created_by) VALUES($1,'final',1,0,$2::jsonb,$3,ih_current_user_id()) RETURNING id",
        [other, JSON.stringify({ exportedAt: "2026-12-02T03:00:00Z", note: "synthetic integrity marker" }), "0".repeat(64)],
      ),
    );
    await setSessionStatus(db, admin, other, "exported");
    for (const resource of ["snapshots", "lines"] as const) {
      const result = await get(resource, bearer, "", bad.rows[0]!.id);
      expect(result.status).toBe(500);
      expect(await result.text()).not.toContain("synthetic integrity marker");
    }
  });
  it("rejects worker issuance/revocation and denied scope, expiry, revocation or disabled issuer", async () => {
    await expect(call(worker, (ctx) => issueCredential(ctx, "denied", 1))).rejects.toMatchObject({ status: 403 });
    const issued = await call(admin, (ctx) => issueCredential(ctx, "negative controls", 1));
    await expect(call(worker, (ctx) => revokeCredential(ctx, issued.id))).rejects.toMatchObject({ status: 403 });
    await asOwner(db, (sql) => sql.query("UPDATE ofl_credentials SET scope='none' WHERE id=$1", [issued.id]));
    expect((await get("locations", issued.token)).status).toBe(403);
    await asOwner(db, (sql) =>
      sql.query("UPDATE ofl_credentials SET scope='inventory:read', expires_at=now()-interval '1 hour' WHERE id=$1", [issued.id]),
    );
    expect((await get("locations", issued.token)).status).toBe(401);
    const rotated = await call(admin, (ctx) => issueCredential(ctx, "replacement", 1));
    const secondAdmin = await createUser(db, "admin");
    const stamped = await call(secondAdmin, (ctx) => issueCredential(ctx, "disabled issuer", 1));
    await as(db, admin, (sql) => sql.query("UPDATE app_users SET status='disabled' WHERE id=$1", [secondAdmin.id]));
    expect((await get("locations", stamped.token)).status).toBe(401);
    await call(admin, (ctx) => revokeCredential(ctx, rotated.id));
    expect((await get("locations", rotated.token)).status).toBe(401);
    const metadata = await asOwner(db, (sql) =>
      sql.query<{ verifier: boolean; used: boolean }>(
        "SELECT secret_hash=sha256(convert_to($1,'UTF8')) AS verifier,last_used_at IS NOT NULL AS used FROM ofl_credentials WHERE id=$2",
        [bearer, bearer.slice(4, 40)],
      ),
    );
    expect(metadata.rows[0]).toEqual({ verifier: true, used: true });
  });

  it("freezes only proven planned location IDs; keeps zero, blank, and draft boundaries", async () => {
    const canonical = await as(db, admin, async (sql) => {
      const place = await sql.query<{ id: string }>("INSERT INTO locations(name) VALUES ('R1 warehouse') RETURNING id");
      for (const sku of ["R1-ZERO", "R1-UNKNOWN", "R1-EDITED"]) {
        await sql.query("INSERT INTO items(sku,name,unit,location_id) VALUES ($1,$1,'pcs',$2)", [sku, place.rows[0]!.id]);
      }
      return place.rows[0]!.id;
    });
    const planned = await call(admin, (ctx) => prepareSession(ctx, { name: "R1 sources", note: null, dueDate: null, prepare: "items" }));
    await addLine(db, admin, planned.id, { sku: "R1-MANUAL", name: "R1-MANUAL", location: "R1 warehouse", quantity: 2 });
    await as(db, admin, async (sql) => {
      await sql.query("UPDATE count_lines SET quantity=0 WHERE session_id=$1 AND sku='R1-ZERO'", [planned.id]);
      await sql.query("UPDATE count_lines SET location='R1 warehouse override' WHERE session_id=$1 AND sku='R1-EDITED'", [planned.id]);
      // Renaming a master must not relabel existing CSVs or create false matches.
      await sql.query("UPDATE locations SET name='R1 warehouse renamed' WHERE id=$1", [canonical]);
    });
    const exportAtVersion = (kind: 'draft' | 'final') => call(admin, async (ctx) => {
      const rev = await ctx.sql.query<{ version: number }>("SELECT version FROM count_sessions WHERE id=$1", [planned.id]);
      return createExport(ctx, planned.id, { kind, expectedVersion: rev.rows[0]!.version });
    });
    const draft = await exportAtVersion("draft");
    expect((await get("lines", bearer, "", draft.id)).status).toBe(404);
    await setSessionStatus(db, admin, planned.id, "closed");
    const final = await exportAtVersion("final");
    const { data } = await (await get("lines", bearer, "", final.id)).json();
    const bySku = (sku: string) => data.find((l: { sku: string }) => l.sku === sku);
    expect(bySku("R1-ZERO")).toMatchObject({ locationId: canonical, locationLabel: "R1 warehouse", quantity: 0 });
    expect(bySku("R1-UNKNOWN")).toMatchObject({ locationId: canonical, locationLabel: "R1 warehouse", quantity: null });
    expect(bySku("R1-MANUAL")).toMatchObject({ locationId: null, locationLabel: "R1 warehouse", quantity: 2 });
    expect(bySku("R1-EDITED")).toMatchObject({ locationId: null, locationLabel: "R1 warehouse override" });
    const download = () => call(admin, (ctx) => renderExport(ctx, final.id, { format: "csv", locale: "en", bom: false }));
    const csv = (await download()).body;
    const header = csv.split(/\r?\n/)[0]!.split(',');
    const qty = header.indexOf("Quantity");
    expect(qty).toBeGreaterThan(-1);
    expect(csv.split(/\r?\n/).find((l) => l.includes("R1-ZERO"))?.split(',')[qty]).toBe("0");
    expect(csv.split(/\r?\n/).find((l) => l.includes("R1-UNKNOWN"))?.split(',')[qty]).toBe("");
    expect(csv).not.toContain(canonical);
    await as(db, admin, (sql) => sql.query("UPDATE locations SET name='R1 warehouse later' WHERE id=$1", [canonical]));
    expect((await download()).body).toBe(csv);
  });
  it("rejects HTTP writes and enforces no writes, no user or private master columns at the SQL layer", async () => {
    expect(rejectMethod().status).toBe(405);
    for (const stmt of [
      "UPDATE ih.items SET is_active=false",
      "SELECT note FROM ih.items",
      "SELECT login_id FROM ih.app_users",
      "SELECT secret_hash FROM ih.ofl_credentials",
    ]) {
      await expect(
        db.transaction(async (sql) => {
          await sql.exec("SET LOCAL ROLE ih_ofl_reader");
          await sql.query("SELECT set_config('ih.ofl_bearer',$1,true)", [bearer]);
          await sql.query(stmt);
        }),
      ).rejects.toMatchObject({ code: "42501" });
    }
  });
});
