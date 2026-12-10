import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../../src/server/auth/crypto.ts";
import { asOwner, inRequest } from "../../src/server/db/context.ts";
import { migrate } from "../../src/server/db/migrate.ts";
import { PgliteDatabase } from "../../src/server/db/pglite-driver.ts";
import type { Database } from "../../src/server/db/types.ts";
import { type AppError, toAppError } from "../../src/server/errors.ts";
import { verifyAudit } from "../../src/server/services/audit-log.ts";
import { acceptInvitation, login, logout } from "../../src/server/services/auth.ts";
import { createBackup, restoreBackup } from "../../src/server/services/backup.ts";
import { type Ctx, loadMe } from "../../src/server/services/common.ts";
import { listDuplicates, reviewDuplicate } from "../../src/server/services/duplicates.ts";
import { createExport, listExports, renderExport } from "../../src/server/services/exports.ts";
import { commitImport, previewImport } from "../../src/server/services/imports.ts";
import { createLine, deleteLine, listLines, restoreLine, setQuantity, updateLine } from "../../src/server/services/lines.ts";
import { closeSession, createSession, getStats, reopenSession } from "../../src/server/services/sessions.ts";
import { completeSetup, ensureSetupCode, getPublicInfo } from "../../src/server/services/setup.ts";
import { createInvitation } from "../../src/server/services/users.ts";

/**
 * End-to-end business workflow on a real PostgreSQL engine, shared by three runs:
 *  - tests/db/workflow.test.ts        → embedded PGlite driver (in-process)
 *  - tests/pgwire/workflow.test.ts    → node-postgres driver over the PostgreSQL wire protocol (PGlite behind it)
 *  - tests/postgres/workflow.test.ts  → node-postgres driver against a PostgreSQL server
 * `serverLocks` enables the row-lock tests that need several real connections (PostgreSQL server only).
 */
export function workflowSuite(open: () => Promise<{ db: Database; close: () => Promise<void> }>, options: { serverLocks?: boolean } = {}) {
  let db: Database;
  let closeDb: () => Promise<void> = async () => undefined;
  const tokens: Record<string, string> = {};

  async function call<T>(who: string, fn: (ctx: Ctx) => Promise<T>): Promise<T> {
    return inRequest(db, { sessionToken: tokens[who] ?? null, requestId: randomUUID() }, async (sql) => {
      const me = await loadMe(sql);
      return fn({ sql, me, requestId: "test" });
    });
  }

  async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
    try {
      await promise;
    } catch (error) {
      const appError = toAppError(error);
      expect(appError.code).toBe(code);
      return appError;
    }
    throw new Error(`expected ${code}`);
  }

  const meta = { userAgent: "vitest", ttlHours: 1 };

  beforeAll(async () => {
    const opened = await open();
    db = opened.db;
    closeDb = opened.close;
    await migrate(db);
  });

  afterAll(async () => {
    await closeDb();
  });

  describe("first-run setup", () => {
    it("cannot be claimed without the one-time code and cannot run twice", async () => {
      expect((await getPublicInfo(db, "t")).needsSetup).toBe(true);
      const code = await ensureSetupCode(db);
      expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
      const passwordHash = await hashPassword("correct horse battery");
      const base = { workspaceName: "Workshop", loginId: "owner", displayName: "Owner", passwordHash, locale: "ja" as const };
      await expectCode(completeSetup(db, "t", { ...base, setupCode: "WRONG-CODE0" }), "setup_code_invalid");
      // Lower case and without dash is accepted (normalised).
      const adminId = await completeSetup(db, "t", { ...base, setupCode: (code as string).toLowerCase().replace("-", "") });
      expect(adminId).toBeTruthy();
      await expectCode(completeSetup(db, "t", { ...base, loginId: "intruder", setupCode: code as string }), "setup_already_done");
      expect(await ensureSetupCode(db)).toBeNull();
      expect((await getPublicInfo(db, "t")).needsSetup).toBe(false);
    });

    it("logs in with the password and rejects a wrong one", async () => {
      await expectCode(login(db, "t", { loginId: "owner", password: "nope nope nope" }, meta), "invalid_credentials");
      await expectCode(login(db, "t", { loginId: "ghost", password: "whatever123" }, meta), "invalid_credentials");
      const ok = await login(db, "t", { loginId: "OWNER ", password: "correct horse battery" }, meta);
      tokens.admin = ok.token;
      const me = await call("admin", async (ctx) => ctx.me);
      expect(me?.role).toBe("admin");
    });
  });

  describe("team", () => {
    it("invites a worker and a viewer", async () => {
      for (const [name, role] of [
        ["worker_a", "worker"],
        ["worker_b", "worker"],
        ["viewer", "viewer"],
      ] as const) {
        const { token } = await call("admin", (ctx) => createInvitation(ctx, { loginId: name, displayName: null, role }));
        const accepted = await acceptInvitation(db, "t", { token, displayName: name, password: "long enough pw" }, meta);
        tokens[name] = accepted.token;
        await expectCode(acceptInvitation(db, "t", { token, displayName: name, password: "long enough pw" }, meta), "invitation_invalid");
      }
      const me = await call("worker_a", async (ctx) => ctx.me);
      expect(me?.role).toBe("worker");
    });

    it("workers cannot invite or create sessions", async () => {
      await expectCode(
        call("worker_a", (ctx) => createInvitation(ctx, { loginId: "x-user", displayName: null, role: "admin" })),
        "forbidden",
      );
      await expectCode(
        call("worker_a", (ctx) => createSession(ctx, { name: "x", dueDate: null, note: null, prepare: "none" })),
        "forbidden",
      );
    });
  });

  let sessionId = "";

  describe("count workflow", () => {
    it("imports items from CSV with preview and fingerprint check", async () => {
      const csv =
        "品番,品名,単位,区分,場所\nA-1024,マウントブラケット,個,完成品,A-01\nB-0720,六角ボルト M8,個,貯蔵品,B-01\nM-0092,鋼板 1.6mm,枚,材料,C-03\n";
      const request = {
        kind: "items" as const,
        sessionId: null,
        fileName: "items.csv",
        csv,
        options: { duplicateMode: "skip" as const, errorMode: "all_or_nothing" as const, createMissingMasters: true },
      };
      const preview = await call("admin", (ctx) => previewImport(ctx, request));
      expect(preview.plan.counts).toEqual({ insert: 3, update: 0, skip: 0, error: 0 });
      expect(preview.plan.newMasters.categories).toEqual(["完成品", "材料", "貯蔵品"].sort());
      await expectCode(
        call("admin", (ctx) => commitImport(ctx, { ...request, fingerprint: "0".repeat(64) })),
        "preview_stale",
      );
      const result = await call("admin", (ctx) => commitImport(ctx, { ...request, fingerprint: preview.fingerprint }));
      expect(result.inserted).toBe(3);
      // Re-importing the same file changes nothing (skip mode).
      const again = await call("admin", (ctx) => previewImport(ctx, request));
      expect(again.plan.counts.skip).toBe(3);
      expect(again.plan.canCommit).toBe(false);
    });

    it("creates a session with planned targets from the item master", async () => {
      const session = await call("admin", (ctx) =>
        createSession(ctx, { name: "2026年12月 棚卸し", dueDate: "2026-12-04", note: null, prepare: "items" }),
      );
      sessionId = session.id;
      expect(session.status).toBe("active");
      expect(session.dueDate).toBe("2026-12-04");
      const stats = await call("viewer", (ctx) => getStats(ctx, sessionId));
      expect(stats).toMatchObject({ total: 3, counted: 0, pending: 3, plannedTotal: 3, progressPercent: 0 });
    });

    it("two workers count concurrently; the stale write is rejected, never silently overwritten", async () => {
      const page = await call("worker_a", (ctx) => listLines(ctx, sessionId, { state: "pending", page: 1, pageSize: 50 }));
      const bolt = page.items.find((l) => l.sku === "B-0720");
      expect(bolt).toBeDefined();
      const [a, b] = await Promise.allSettled([
        call("worker_a", (ctx) => setQuantity(ctx, bolt!.id, { quantity: 120, expectedVersion: bolt!.version })),
        call("worker_b", (ctx) => setQuantity(ctx, bolt!.id, { quantity: 80, expectedVersion: bolt!.version })),
      ]);
      const outcomes = [a, b].map((r) => r.status);
      expect(outcomes.sort()).toEqual(["fulfilled", "rejected"]);
      const rejected = [a, b].find((r) => r.status === "rejected") as PromiseRejectedResult;
      const err = toAppError(rejected.reason);
      expect(err.code).toBe("version_conflict");
      const current = err.details?.current as { quantity: number } | undefined;
      expect(current?.quantity).toBeTypeOf("number");
    });

    it("zero is a count; null is not; the progress rate follows", async () => {
      const lines = await call("worker_a", (ctx) => listLines(ctx, sessionId, { state: "pending", page: 1, pageSize: 50 }));
      const steel = lines.items.find((l) => l.sku === "M-0092")!;
      await call("worker_a", (ctx) => setQuantity(ctx, steel.id, { quantity: 0, expectedVersion: steel.version }));
      const stats = await call("viewer", (ctx) => getStats(ctx, sessionId));
      expect(stats).toMatchObject({ counted: 2, pending: 1, progressPercent: 66 });
    });

    it("retries with the same client request id do not create a second line", async () => {
      const input = {
        itemId: null,
        sku: "A-1024",
        name: "マウントブラケット",
        category: "完成品",
        location: "A-03",
        unit: "個",
        quantity: 32,
        note: null,
        extra: {},
        clientRequestId: randomUUID(),
      };
      const first = await call("worker_b", (ctx) => createLine(ctx, sessionId, input));
      const retry = await call("worker_b", (ctx) => createLine(ctx, sessionId, input));
      expect(retry.replayed).toBe(true);
      expect(retry.line.id).toBe(first.line.id);
      expect(first.sameSku).toBe(1);
    });

    it("duplicate groups are listed, reviewed and invalidated by later edits", async () => {
      const groups = await call("worker_a", (ctx) => listDuplicates(ctx, sessionId));
      expect(groups).toHaveLength(1);
      const group = groups[0]!;
      expect(group.spansLocations).toBe(true);
      const reviewed = await call("worker_a", (ctx) =>
        reviewDuplicate(ctx, sessionId, { skuKey: group.skuKey, signature: group.signature, note: "A-01 と A-03 に分散保管" }),
      );
      expect(reviewed.reviewed).toBe(true);
      await expectCode(
        call("viewer", (ctx) => reviewDuplicate(ctx, sessionId, { skuKey: group.skuKey, signature: group.signature, note: null })),
        "forbidden",
      );
      const line = group.lines.find((l) => l.location === "A-03")!;
      const fresh = await call("worker_a", (ctx) => listLines(ctx, sessionId, { q: "A-1024", state: "all", page: 1, pageSize: 50 }));
      const current = fresh.items.find((l) => l.id === line.id)!;
      await call("worker_a", (ctx) => setQuantity(ctx, current.id, { quantity: 129, expectedVersion: current.version }));
      const after = await call("worker_a", (ctx) => listDuplicates(ctx, sessionId));
      expect(after[0]?.reviewed).toBe(false);
    });

    it("soft delete and restore of a line", async () => {
      const created = await call("worker_a", (ctx) =>
        createLine(ctx, sessionId, {
          itemId: null,
          sku: "TMP-1",
          name: "Temporary",
          category: null,
          location: null,
          unit: "個",
          quantity: 1,
          note: null,
          extra: {},
          clientRequestId: randomUUID(),
        }),
      );
      const deleted = await call("worker_a", (ctx) => deleteLine(ctx, created.line.id, created.line.version));
      expect(deleted.deletedAt).not.toBeNull();
      await expectCode(
        call("worker_b", (ctx) => restoreLine(ctx, created.line.id)),
        "not_owner",
      );
      const restored = await call("worker_a", (ctx) => restoreLine(ctx, created.line.id));
      expect(restored.deletedAt).toBeNull();
      const again = await call("worker_a", (ctx) => deleteLine(ctx, restored.id, restored.version));
      expect(again.deletedAt).not.toBeNull();
    });

    it("closing requires acknowledging pending lines; workers cannot edit afterwards", async () => {
      const session = await call("admin", (ctx) => getStats(ctx, sessionId));
      expect(session.pending).toBe(1);
      const s = await call("admin", (ctx) => import("../../src/server/services/sessions.ts").then((m) => m.getSession(ctx, sessionId)));
      await expectCode(
        call("admin", (ctx) => closeSession(ctx, sessionId, { expectedVersion: s.version, acknowledgePending: false })),
        "pending_not_acknowledged",
      );
      const closed = await call("admin", (ctx) => closeSession(ctx, sessionId, { expectedVersion: s.version, acknowledgePending: true }));
      expect(closed.status).toBe("closed");
      const lines = await call("worker_a", (ctx) => listLines(ctx, sessionId, { state: "all", page: 1, pageSize: 50 }));
      const any = lines.items[0]!;
      await expectCode(
        call("worker_a", (ctx) => setQuantity(ctx, any.id, { quantity: 5, expectedVersion: any.version })),
        "session_not_editable",
      );
      // Reopen and close again works (closed ⇄ active).
      const reopened = await call("admin", (ctx) => reopenSession(ctx, sessionId, closed.version));
      const pending = (await call("admin", (ctx) => listLines(ctx, sessionId, { state: "pending", page: 1, pageSize: 50 }))).items[0]!;
      await call("admin", (ctx) =>
        updateLine(ctx, pending.id, {
          itemId: pending.itemId,
          sku: pending.sku,
          name: pending.name,
          category: pending.category,
          location: pending.location,
          unit: pending.unit,
          quantity: 128,
          note: null,
          extra: {},
          expectedVersion: pending.version,
        }),
      );
      await call("admin", (ctx) => closeSession(ctx, sessionId, { expectedVersion: reopened.version, acknowledgePending: false }));
    });

    it("final export freezes the session; downloads render the stored snapshot", async () => {
      const s = await call("admin", (ctx) => import("../../src/server/services/sessions.ts").then((m) => m.getSession(ctx, sessionId)));
      await expectCode(
        call("worker_a", (ctx) => createExport(ctx, sessionId, { kind: "final", expectedVersion: s.version })),
        "forbidden",
      );
      const record = await call("admin", (ctx) => createExport(ctx, sessionId, { kind: "final", expectedVersion: s.version }));
      expect(record.rowCount).toBe(4);
      const after = await call("admin", (ctx) => import("../../src/server/services/sessions.ts").then((m) => m.getSession(ctx, sessionId)));
      expect(after.status).toBe("exported");
      await expectCode(
        call("admin", (ctx) => reopenSession(ctx, sessionId, after.version)),
        "invalid_status",
      );
      const csv = await call("viewer", (ctx) => renderExport(ctx, record.id, { format: "csv", bom: true, locale: "ja" }));
      expect(csv.body.startsWith("\uFEFF品番,品名")).toBe(true);
      expect(csv.body).toContain("M-0092,鋼板 1.6mm,材料,C-03,0,枚,入力済み");
      const json = await call("worker_a", (ctx) => renderExport(ctx, record.id, { format: "json", bom: false, locale: "en" }));
      const parsed = JSON.parse(json.body);
      expect(parsed.schemaVersion).toBe(1);
      expect(parsed.summary).toEqual({ lines: 4, counted: 4, notCounted: 0 });
      const again = await call("viewer", (ctx) => renderExport(ctx, record.id, { format: "json", bom: false, locale: "en" }));
      expect(again.body).toBe(json.body);
      const history = await call("viewer", (ctx) => listExports(ctx, sessionId));
      expect(history.map((h) => h.kind)).toEqual(["final"]);
    });

    it("logout revokes the session token", async () => {
      const extra = await login(db, "t", { loginId: "viewer", password: "long enough pw" }, meta);
      await logout(db, "t", extra.token);
      const me = await inRequest(db, { sessionToken: extra.token, requestId: "t" }, (sql) => loadMe(sql));
      expect(me).toBeNull();
    });

    it("the audit chain is intact and contains the workflow", async () => {
      const result = await call("admin", (ctx) => verifyAudit(ctx));
      expect(result.firstBrokenSeq).toBeNull();
      const actions = await asOwner(db, (sql) => sql.query<{ action: string }>("SELECT DISTINCT action FROM audit_events"));
      const set = new Set(actions.rows.map((r) => r.action));
      for (const a of [
        "setup.complete",
        "auth.login",
        "auth.login_failed",
        "user.invite",
        "import.commit",
        "session.create",
        "line.update",
        "duplicate.review",
        "session.close",
        "export.create",
        "export.download",
      ]) {
        expect(set.has(a), a).toBe(true);
      }
    });
  });

  describe("backup and restore", () => {
    it("round-trips into a fresh database and refuses to overwrite a used one", async () => {
      const backup = await createBackup(db);
      expect(backup.counts.count_lines).toBeGreaterThan(0);
      const serialized = JSON.stringify(backup);
      expect(serialized).not.toContain("test-token");
      const target = await PgliteDatabase.open("memory");
      try {
        await migrate(target);
        const counts = await restoreBackup(target, JSON.parse(serialized));
        expect(counts).toEqual(backup.counts);
        // Users can sign in on the restored database; setup cannot be re-run.
        const signIn = await login(target, "t", { loginId: "owner", password: "correct horse battery" }, meta);
        expect(signIn.token).toBeTruthy();
        expect((await getPublicInfo(target, "t")).needsSetup).toBe(false);
        await expect(restoreBackup(target, JSON.parse(serialized))).rejects.toThrow(/already contains data/);
      } finally {
        await target.close();
      }
    });

    it("detects a modified backup through the audit hash chain", async () => {
      const backup = await createBackup(db);
      const first = backup.tables.audit_events[0] as Record<string, unknown>;
      first.details = { tampered: true };
      const target = await PgliteDatabase.open("memory");
      try {
        await migrate(target);
        await expect(restoreBackup(target, backup)).rejects.toThrow(/hash chain is broken/);
        const users = await asOwner(target, (sql) => sql.query<{ n: number }>("SELECT count(*)::int AS n FROM app_users"));
        expect(users.rows[0]?.n).toBe(0);
      } finally {
        await target.close();
      }
    });
  });

  describe("row locks between connections (PostgreSQL server only)", () => {
    // PGlite serves one connection at a time, so these races can only happen on a real server (pnpm test:postgres).
    // Enabled by the caller, not by an environment variable: a PG_TEST_URL exported in the shell must not turn them
    // on for the PGlite runs.
    const onServer = options.serverLocks === true;
    const pendingLine = () => ({
      itemId: null,
      sku: "L-0001",
      name: "Lock test part",
      category: null,
      location: null,
      unit: "個",
      quantity: null,
      note: null,
      extra: {},
      clientRequestId: randomUUID(),
    });
    /** A gate that keeps a transaction open; `opened` resolves once the transaction did its write. */
    const gate = () => {
      let release!: () => void;
      let opened!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reached = new Promise<void>((resolve) => {
        opened = resolve;
      });
      return { release, released, opened, reached };
    };
    const settledWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> => {
      let settled = false;
      void promise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      await new Promise((resolve) => setTimeout(resolve, ms));
      return settled;
    };

    it.skipIf(!onServer)("closing waits for a line that is still being saved, then sees it as not counted", async () => {
      expect(db.kind).toBe("postgres");
      const session = await call("admin", (ctx) =>
        createSession(ctx, { name: "Lock test: close after write", dueDate: null, note: null, prepare: "none" }),
      );
      const g = gate();
      // Transaction A saves a not-counted line and stays open (holding its lock on the session row).
      const writer = call("worker_a", async (ctx) => {
        try {
          return await createLine(ctx, session.id, pendingLine());
        } finally {
          g.opened();
          await g.released;
        }
      });
      try {
        await g.reached;
        // Transaction B must wait for A instead of counting without A's line.
        const closing = call("admin", (ctx) =>
          closeSession(ctx, session.id, { expectedVersion: session.version, acknowledgePending: false }),
        );
        const settledEarly = await settledWithin(closing, 750);
        g.release();
        await writer;
        expect(settledEarly).toBe(false);
        await expectCode(closing, "pending_not_acknowledged");
      } finally {
        g.release();
      }
    });

    it.skipIf(!onServer)("a line saved while the session is being closed waits, then is refused", async () => {
      expect(db.kind).toBe("postgres");
      const session = await call("admin", (ctx) =>
        createSession(ctx, { name: "Lock test: write during close", dueDate: null, note: null, prepare: "none" }),
      );
      const g = gate();
      // Transaction B closes the session and stays open (holding FOR UPDATE on the session row).
      const closer = call("admin", async (ctx) => {
        try {
          return await closeSession(ctx, session.id, { expectedVersion: session.version, acknowledgePending: true });
        } finally {
          g.opened();
          await g.released;
        }
      });
      try {
        await g.reached;
        // Transaction A must wait for B and then see the closed session.
        const writing = call("worker_a", (ctx) => createLine(ctx, session.id, pendingLine()));
        const settledEarly = await settledWithin(writing, 750);
        g.release();
        expect((await closer).status).toBe("closed");
        expect(settledEarly).toBe(false);
        await expectCode(writing, "session_not_editable");
        const stats = await call("admin", (ctx) => getStats(ctx, session.id));
        expect(stats.total).toBe(0);
      } finally {
        g.release();
      }
    });
  });
}
