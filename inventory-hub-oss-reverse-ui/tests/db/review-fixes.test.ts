/**
 * Regression tests for findings of the first independent review (2026-12-03).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workspaceInput } from "../../src/domain/validation.ts";
import { hashPassword } from "../../src/server/auth/crypto.ts";
import { asOwner } from "../../src/server/db/context.ts";
import { migrate } from "../../src/server/db/migrate.ts";
import { PgliteDatabase } from "../../src/server/db/pglite-driver.ts";
import type { Database } from "../../src/server/db/types.ts";
import { toAppError } from "../../src/server/errors.ts";
import { login } from "../../src/server/services/auth.ts";
import { createBackup, restoreBackup } from "../../src/server/services/backup.ts";
import { type Ctx, loadMe } from "../../src/server/services/common.ts";
import { createLine, updateLine } from "../../src/server/services/lines.ts";
import { createItem, createMaster, listItems, listMaster, reorderMaster } from "../../src/server/services/masters.ts";
import { DEFAULT_UNITS, seedDefaultUnits } from "../../src/server/services/setup.ts";
import { getWorkspace, updateWorkspace } from "../../src/server/services/workspace.ts";
import { as, createSession, createTestDb, createUser, type TestUser } from "./helpers.ts";

let db: Database;
let admin: TestUser;
let worker: TestUser;

function call<T>(user: TestUser, fn: (ctx: Ctx) => Promise<T>): Promise<T> {
  return as(db, user, async (sql) => fn({ sql, me: await loadMe(sql), requestId: "t" }));
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return toAppError(e).code;
  }
}

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin");
  worker = await createUser(db, "worker");
});
afterAll(async () => db.close());

const line = (extra: Record<string, string>) => ({
  itemId: null,
  sku: "R-1",
  name: "Review item",
  category: null,
  location: null,
  unit: "pcs",
  quantity: 3,
  note: null,
  extra,
});

describe("custom fields", () => {
  it("removing a field does not block editing lines that have a value for it, and keeps the stored value", async () => {
    const sessionId = await createSession(db, admin, "Fields");
    const ws = await call(admin, getWorkspace);
    const withLot = await call(admin, (ctx) =>
      updateWorkspace(ctx, {
        name: ws.name,
        defaultLocale: ws.defaultLocale,
        retentionDays: ws.retentionDays,
        customFields: [{ key: "lot", label: "Lot" }],
        expectedVersion: ws.version,
      }),
    );
    const created = await call(worker, (ctx) => createLine(ctx, sessionId, { ...line({ lot: "L1" }), clientRequestId: randomUUID() }));
    await call(admin, (ctx) =>
      updateWorkspace(ctx, {
        name: withLot.name,
        defaultLocale: withLot.defaultLocale,
        retentionDays: withLot.retentionDays,
        customFields: [],
        expectedVersion: withLot.version,
      }),
    );
    // The client still sends the hidden value of the removed field.
    const saved = await call(worker, (ctx) =>
      updateLine(ctx, created.line.id, { ...line({ lot: "L1" }), quantity: 4, expectedVersion: created.line.version }),
    );
    expect(saved.line.quantity).toBe(4);
    expect(saved.line.extra).toEqual({ lot: "L1" });
    // New lines still accept only configured fields.
    expect(await code(call(worker, (ctx) => createLine(ctx, sessionId, { ...line({ lot: "L2" }), clientRequestId: randomUUID() })))).toBe(
      "validation",
    );
  });

  it("an edit that does not send a configured field keeps its value; an empty string clears it", async () => {
    const sessionId = await createSession(db, admin, "Stale tab");
    const ws = await call(admin, getWorkspace);
    await call(admin, (ctx) =>
      updateWorkspace(ctx, {
        name: ws.name,
        defaultLocale: ws.defaultLocale,
        retentionDays: ws.retentionDays,
        customFields: [{ key: "lot", label: "Lot" }],
        expectedVersion: ws.version,
      }),
    );
    const created = await call(worker, (ctx) => createLine(ctx, sessionId, { ...line({ lot: "L9" }), clientRequestId: randomUUID() }));
    // A tab with older settings (no "lot") edits only the quantity.
    const kept = await call(worker, (ctx) =>
      updateLine(ctx, created.line.id, { ...line({}), quantity: 5, expectedVersion: created.line.version }),
    );
    expect(kept.line.extra).toEqual({ lot: "L9" });
    const cleared = await call(worker, (ctx) =>
      updateLine(ctx, created.line.id, { ...line({ lot: "" }), quantity: 5, expectedVersion: kept.line.version }),
    );
    expect(cleared.line.extra).toEqual({});
  });

  it("a value typed into a removed field is refused, not dropped silently; kept values never block saving", async () => {
    const sessionId = await createSession(db, admin, "Removed field");
    const set = async (customFields: { key: string; label: string }[]) => {
      const ws = await call(admin, getWorkspace);
      await call(admin, (ctx) =>
        updateWorkspace(ctx, {
          name: ws.name,
          defaultLocale: ws.defaultLocale,
          retentionDays: ws.retentionDays,
          customFields,
          expectedVersion: ws.version,
        }),
      );
    };
    const long = "長".repeat(200); // 600 bytes in UTF-8
    await set([1, 2, 3, 4, 5].map((n) => ({ key: `old${n}`, label: `Old ${n}` })));
    const created = await call(worker, (ctx) =>
      createLine(ctx, sessionId, {
        ...line(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`old${n}`, long]))),
        clientRequestId: randomUUID(),
      }),
    );
    await set([1, 2, 3, 4, 5].map((n) => ({ key: `new${n}`, label: `New ${n}` })));
    // A stale tab types into a removed field → refused.
    expect(
      await code(
        call(worker, (ctx) => updateLine(ctx, created.line.id, { ...line({ old1: "changed" }), expectedVersion: created.line.version })),
      ),
    ).toBe("validation");
    // Filling all new fields would exceed the size limit together with the kept old values: the old values give way.
    const saved = await call(worker, (ctx) =>
      updateLine(ctx, created.line.id, {
        ...line(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`new${n}`, long]))),
        expectedVersion: created.line.version,
      }),
    );
    expect(Object.keys(saved.line.extra).sort()).toEqual(["new1", "new2", "new3", "new4", "new5"]);
  });

  it("rejects keys the audit log would refuse (e.g. cookie_type)", () => {
    const r = workspaceInput.safeParse({
      name: "W",
      defaultLocale: "ja",
      retentionDays: 30,
      customFields: [{ key: "cookie_type", label: "Cookie" }],
      expectedVersion: 1,
    });
    expect(r.success).toBe(false);
  });
});

describe("audit details stay small", () => {
  it("a long master list can be reordered (the audit row stores a digest, not every id)", async () => {
    await asOwner(db, (sql) =>
      sql.query("INSERT INTO categories (name, sort_order) SELECT 'Bulk ' || g, g FROM generate_series(1, 450) g"),
    );
    const all = await call(admin, (ctx) => listMaster(ctx, "categories", true));
    const reversed = all.map((m) => m.id).reverse();
    const after = await call(admin, (ctx) => reorderMaster(ctx, "categories", reversed));
    expect(after[0]?.id).toBe(reversed[0]);
  });
});

describe("item search", () => {
  it("finds an item by a barcode containing LIKE wildcards", async () => {
    await call(admin, (ctx) => createMaster(ctx, "units", { name: "pc", isActive: true }));
    await call(admin, (ctx) =>
      createItem(ctx, {
        sku: "BC-1",
        name: "Barcode item",
        unit: "pc",
        categoryId: null,
        locationId: null,
        barcode: "AB_12%",
        note: null,
        isActive: true,
      }),
    );
    const page = await call(admin, (ctx) => listItems(ctx, { q: "AB_12%", includeInactive: false, page: 1, pageSize: 10 }));
    expect(page.items.map((i) => i.sku)).toEqual(["BC-1"]);
  });
});

describe("sign-in failures", () => {
  it("audit failures against existing accounts only (unknown IDs go to the server log)", async () => {
    const hash = await hashPassword("right password 1");
    await asOwner(db, (sql) =>
      sql.query("INSERT INTO app_users (login_id, display_name, role, password_hash) VALUES ('carol', 'Carol', 'worker', $1)", [hash]),
    );
    const count = async () =>
      (
        await asOwner(db, (sql) =>
          sql.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_events WHERE action = 'auth.login_failed'"),
        )
      ).rows[0]?.n ?? 0;
    const before = await count();
    const meta = { userAgent: "vitest", ttlHours: 1 };
    expect(await code(login(db, "t", { loginId: "nobody-here", password: "x" }, meta))).toBe("invalid_credentials");
    expect(await count()).toBe(before);
    expect(await code(login(db, "t", { loginId: "carol", password: "wrong" }, meta))).toBe("invalid_credentials");
    expect(await count()).toBe(before + 1);
  });
});

describe("setup defaults", () => {
  it("creates default units once, as the new administrator", async () => {
    const fresh = await createTestDb();
    try {
      const owner = await createUser(fresh, "admin");
      await seedDefaultUnits(fresh, "t", owner.token, "ja");
      await seedDefaultUnits(fresh, "t", owner.token, "ja");
      const units = await as(fresh, owner, async (sql) => listMaster({ sql, me: await loadMe(sql), requestId: "t" }, "units", true));
      expect(units.map((u) => u.name)).toEqual(DEFAULT_UNITS.ja);
    } finally {
      await fresh.close();
    }
  });
});

describe("restore", () => {
  it("refuses a target that already has audit rows, naming the table", async () => {
    const backup = await createBackup(db);
    const target = await PgliteDatabase.open("memory");
    try {
      await migrate(target);
      await asOwner(target, (sql) => sql.query("SELECT ih_audit('test.event', 'test', NULL, NULL, '{}'::jsonb, 'test')"));
      await expect(restoreBackup(target, backup)).rejects.toThrow(/already contains data \(audit_events\)/);
    } finally {
      await target.close();
    }
  });
});
