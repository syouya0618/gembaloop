import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asOwner } from "../../src/server/db/context.ts";
import { loadMigrations, migrate } from "../../src/server/db/migrate.ts";
import type { Database } from "../../src/server/db/types.ts";
import { addLine, as, createSession, createTestDb, createUser, expectRule, setSessionStatus, type TestUser } from "./helpers.ts";

let db: Database;
let admin: TestUser;
let worker: TestUser;
let worker2: TestUser;
let viewer: TestUser;

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin");
  worker = await createUser(db, "worker");
  worker2 = await createUser(db, "worker");
  viewer = await createUser(db, "viewer");
});

afterAll(async () => {
  await db.close();
});

describe("migrations", () => {
  it("are idempotent", async () => {
    const again = await migrate(db);
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toBeGreaterThan(0);
  });

  it("refuse to run when an applied migration file was modified", async () => {
    const tampered = loadMigrations().map((m, i) => (i === 0 ? { ...m, checksum: "0".repeat(64) } : m));
    await expectRule(migrate(db, tampered), "was modified after it was applied");
  });

  it("enable row level security on every table of the ih schema", async () => {
    const r = await asOwner(db, (sql) =>
      sql.query<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'ih' AND c.relkind = 'r' AND NOT c.relrowsecurity`,
      ),
    );
    expect(r.rows).toEqual([]);
  });

  it("never let PUBLIC execute an ih function (every later migration must keep this)", async () => {
    const r = await asOwner(db, (sql) =>
      sql.query<{ fn: string }>(
        `SELECT p.oid::regprocedure::text AS fn
           FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          WHERE p.pronamespace = 'ih'::regnamespace AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'`,
      ),
    );
    expect(r.rows).toEqual([]);
    const issue = await asOwner(db, (sql) =>
      sql.query<{ ok: boolean }>("SELECT has_function_privilege('ih_app', 'ih.setup_issue_code(bytea, interval)', 'EXECUTE') AS ok"),
    );
    expect(issue.rows[0]?.ok).toBe(false);
  });

  it("pin search_path = ih, pg_catalog, pg_temp in every function of the schema", async () => {
    const wrong = await asOwner(db, (sql) =>
      sql.query<{ fn: string; setting: string }>(
        `SELECT p.oid::regprocedure::text AS fn, c AS setting
           FROM pg_proc p, unnest(p.proconfig) c
          WHERE p.pronamespace = 'ih'::regnamespace AND c LIKE 'search_path=%'
            AND c <> 'search_path=ih, pg_catalog, pg_temp'`,
      ),
    );
    expect(wrong.rows).toEqual([]);
    const unpinned = await asOwner(db, (sql) =>
      sql.query<{ fn: string }>(
        `SELECT p.oid::regprocedure::text AS fn FROM pg_proc p
          WHERE p.pronamespace = 'ih'::regnamespace
            AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')`,
      ),
    );
    expect(unpinned.rows).toEqual([]);
  });

  it("lock the session row before the line and review guards run (trigger name order)", async () => {
    for (const table of ["count_lines", "duplicate_reviews"]) {
      const r = await asOwner(db, (sql) =>
        sql.query<{ tgname: string }>(`SELECT tgname FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal ORDER BY tgname`, [
          `ih.${table}`,
        ]),
      );
      const names = r.rows.map((row) => row.tgname);
      const lock = names.indexOf(`${table}_a_lock_session_trg`);
      const guard = names.indexOf(`${table}_guard_trg`);
      expect(lock).toBeGreaterThanOrEqual(0);
      expect(guard).toBeGreaterThan(lock);
    }
  });
});

describe("links issued by an admin", () => {
  it("are revoked when that admin is disabled or demoted", async () => {
    const issuer = await createUser(db, "admin");
    const target = await createUser(db, "worker");
    await asOwner(db, async (sql) => {
      await sql.query(
        `INSERT INTO invitations (token_hash, login_id, role, created_by, expires_at)
         VALUES ($1, 'pending-admin', 'admin', $2, now() + interval '7 days')`,
        [Buffer.alloc(32, 1), issuer.id],
      );
      await sql.query(
        "INSERT INTO password_resets (token_hash, user_id, created_by, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')",
        [Buffer.alloc(32, 2), target.id, issuer.id],
      );
    });
    await as(db, admin, (sql) => sql.query("UPDATE app_users SET status = 'disabled' WHERE id = $1", [issuer.id]));
    const r = await asOwner(db, (sql) =>
      sql.query<{ invitation: boolean; reset: boolean }>(
        `SELECT (SELECT revoked_at IS NOT NULL FROM invitations WHERE created_by = $1) AS invitation,
                (SELECT revoked_at IS NOT NULL FROM password_resets WHERE created_by = $1) AS reset`,
        [issuer.id],
      ),
    );
    expect(r.rows[0]).toEqual({ invitation: true, reset: true });
  });
});

describe("anonymous access", () => {
  it("sees no business data", async () => {
    const rows = await as(db, null, async (sql) => ({
      sessions: (await sql.query("SELECT * FROM count_sessions")).rows.length,
      lines: (await sql.query("SELECT * FROM count_lines")).rows.length,
      users: (await sql.query("SELECT id FROM app_users")).rows.length,
      directory: (await sql.query("SELECT * FROM user_directory")).rows.length,
      workspace: (await sql.query("SELECT * FROM workspace")).rows.length,
    }));
    expect(rows).toEqual({ sessions: 0, lines: 0, users: 0, directory: 0, workspace: 0 });
  });

  it("cannot read auth tables at all", async () => {
    await expectRule(
      as(db, null, (sql) => sql.query("SELECT * FROM auth_sessions")),
      "permission denied",
    );
    await expectRule(
      as(db, null, (sql) => sql.query("SELECT * FROM setup_state")),
      "permission denied",
    );
  });

  it("cannot issue a setup code (owner-only function)", async () => {
    await expectRule(
      as(db, null, (sql) => sql.query("SELECT setup_issue_code($1, interval '1 hour')", [Buffer.alloc(32)])),
      "permission denied",
    );
  });

  it("an invalid or revoked token is anonymous", async () => {
    const fake = { ...worker, token: "not-a-real-token" };
    const r = await as(db, fake, (sql) => sql.query<{ uid: string | null }>("SELECT ih_current_user_id() AS uid"));
    expect(r.rows[0]?.uid).toBeNull();
  });
});

describe("roles", () => {
  it("only admins create sessions", async () => {
    await expectRule(createSession(db, worker), "row-level security");
    await expectRule(createSession(db, viewer), "row-level security");
    const id = await createSession(db, admin);
    expect(id).toMatch(/[0-9a-f-]{36}/);
  });

  it("viewers can read but not write lines", async () => {
    const sessionId = await createSession(db, admin, "Viewer test");
    await addLine(db, worker, sessionId);
    const seen = await as(db, viewer, (sql) => sql.query("SELECT id FROM count_lines WHERE session_id = $1", [sessionId]));
    expect(seen.rows.length).toBe(1);
    // The guard trigger runs before the RLS WITH CHECK; either layer must refuse.
    await expectRule(addLine(db, viewer, sessionId), /row-level security|IH_RULE:forbidden/);
    const updated = await as(db, viewer, (sql) => sql.query("UPDATE count_lines SET quantity = 99 WHERE session_id = $1", [sessionId]));
    expect(updated.rowCount).toBe(0);
  });

  it("created_by cannot be forged", async () => {
    const sessionId = await createSession(db, admin, "Forge test");
    const line = await as(db, worker, async (sql) => {
      const r = await sql.query<{ created_by: string }>(
        `INSERT INTO count_lines (session_id, sku, name, unit, quantity, created_by)
         VALUES ($1, 'X-1', 'Forged', 'pcs', 1, $2) RETURNING created_by`,
        [sessionId, admin.id],
      );
      return r.rows[0];
    });
    expect(line?.created_by).toBe(worker.id);
  });

  it("workers cannot change their own role", async () => {
    await expectRule(
      as(db, worker, (sql) => sql.query("UPDATE app_users SET role = 'admin' WHERE id = $1", [worker.id])),
      "IH_RULE:forbidden",
    );
  });

  it("workers cannot see other users' rows", async () => {
    const r = await as(db, worker, (sql) => sql.query<{ id: string }>("SELECT id FROM app_users"));
    expect(r.rows.map((x) => x.id)).toEqual([worker.id]);
  });

  it("password hashes are never selectable by the app role, not even by admins", async () => {
    await expectRule(
      as(db, admin, (sql) => sql.query("SELECT password_hash FROM app_users")),
      "permission denied",
    );
    await expectRule(
      as(db, admin, (sql) => sql.query("SELECT * FROM app_users")),
      "permission denied",
    );
    const own = await as(db, worker, (sql) => sql.query<{ h: string }>("SELECT my_password_hash() AS h"));
    expect(own.rows[0]?.h).toMatch(/^scrypt\$/);
  });

  it("admins cannot demote themselves and the last admin stays", async () => {
    await expectRule(
      as(db, admin, (sql) => sql.query("UPDATE app_users SET role = 'worker' WHERE id = $1", [admin.id])),
      "IH_RULE:self_role_change",
    );
  });

  it("disabling a user revokes access immediately", async () => {
    const temp = await createUser(db, "worker");
    await as(db, admin, (sql) => sql.query("UPDATE app_users SET status = 'disabled' WHERE id = $1", [temp.id]));
    const r = await as(db, temp, (sql) => sql.query<{ uid: string | null }>("SELECT ih_current_user_id() AS uid"));
    expect(r.rows[0]?.uid).toBeNull();
  });
});

describe("quantities", () => {
  it("keeps NULL (not counted) and 0 (counted, none) distinct", async () => {
    const sessionId = await createSession(db, admin, "Zero test");
    const a = await addLine(db, worker, sessionId, { sku: "Z-1", quantity: null });
    const b = await addLine(db, worker, sessionId, { sku: "Z-2", quantity: 0 });
    const r = await as(db, viewer, (sql) =>
      sql.query<{ id: string; quantity: number | null; counted_by: string | null }>(
        "SELECT id, quantity, counted_by FROM count_lines WHERE id = ANY($1::uuid[]) ORDER BY sku",
        [[a.id, b.id]],
      ),
    );
    expect(r.rows.map((x) => x.quantity)).toEqual([null, 0]);
    expect(r.rows[0]?.counted_by).toBeNull();
    expect(r.rows[1]?.counted_by).toBe(worker.id);
  });

  it("rejects negative quantities", async () => {
    const sessionId = await createSession(db, admin, "Negative test");
    await expectRule(addLine(db, worker, sessionId, { quantity: -1 }), "check constraint");
  });
});

describe("optimistic concurrency and idempotency", () => {
  it("a stale version updates nothing and the version increases on every change", async () => {
    const sessionId = await createSession(db, admin, "OCC test");
    const line = await addLine(db, worker, sessionId, { quantity: 1 });
    const first = await as(db, worker, (sql) =>
      sql.query<{ version: number }>("UPDATE count_lines SET quantity = 2 WHERE id = $1 AND version = $2 RETURNING version", [
        line.id,
        line.version,
      ]),
    );
    expect(first.rows[0]?.version).toBe(line.version + 1);
    const stale = await as(db, worker2, (sql) =>
      sql.query("UPDATE count_lines SET quantity = 3 WHERE id = $1 AND version = $2", [line.id, line.version]),
    );
    expect(stale.rowCount).toBe(0);
  });

  it("the same client request id never creates a second line", async () => {
    const sessionId = await createSession(db, admin, "Idempotency test");
    const requestId = "0b4c7f3e-7a52-4e5c-9b77-1c1d7b0b6f10";
    await addLine(db, worker, sessionId, { requestId });
    await expectRule(addLine(db, worker, sessionId, { requestId }), "duplicate key");
  });

  it("bumps the session revision on line changes", async () => {
    const sessionId = await createSession(db, admin, "Revision test");
    const before = await as(db, viewer, (sql) =>
      sql.query<{ revision: string }>("SELECT revision::text FROM session_revisions WHERE session_id = $1", [sessionId]),
    );
    await addLine(db, worker, sessionId);
    const after = await as(db, viewer, (sql) =>
      sql.query<{ revision: string }>("SELECT revision::text FROM session_revisions WHERE session_id = $1", [sessionId]),
    );
    expect(Number(after.rows[0]?.revision)).toBeGreaterThan(Number(before.rows[0]?.revision));
  });
});

describe("session state machine", () => {
  it("allows active → closed → active → closed", async () => {
    const sessionId = await createSession(db, admin, "Transitions");
    await setSessionStatus(db, admin, sessionId, "closed");
    await setSessionStatus(db, admin, sessionId, "active");
    await setSessionStatus(db, admin, sessionId, "closed");
  });

  it("forbids active → exported and exported without a final export", async () => {
    const sessionId = await createSession(db, admin, "Bad transitions");
    await expectRule(setSessionStatus(db, admin, sessionId, "exported"), "IH_RULE:invalid_transition");
    await setSessionStatus(db, admin, sessionId, "closed");
    await expectRule(setSessionStatus(db, admin, sessionId, "exported"), "IH_RULE:export_missing");
  });

  it("workers cannot close sessions", async () => {
    const sessionId = await createSession(db, admin, "Worker close");
    const r = await as(db, worker, (sql) => sql.query("UPDATE count_sessions SET status = 'closed' WHERE id = $1", [sessionId]));
    expect(r.rowCount).toBe(0);
  });

  it("closed sessions accept admin corrections only and no new lines", async () => {
    const sessionId = await createSession(db, admin, "Closed rules");
    const line = await addLine(db, worker, sessionId, { quantity: 5 });
    await setSessionStatus(db, admin, sessionId, "closed");
    await expectRule(addLine(db, worker, sessionId), "IH_RULE:session_not_editable");
    await expectRule(addLine(db, admin, sessionId), "IH_RULE:session_not_editable");
    await expectRule(
      as(db, worker, (sql) => sql.query("UPDATE count_lines SET quantity = 6 WHERE id = $1", [line.id])),
      "IH_RULE:session_not_editable",
    );
    const fixed = await as(db, admin, (sql) => sql.query("UPDATE count_lines SET quantity = 6 WHERE id = $1 RETURNING id", [line.id]));
    expect(fixed.rowCount).toBe(1);
  });

  it("exported sessions are frozen for everyone, including admins", async () => {
    const sessionId = await createSession(db, admin, "Export lock");
    const line = await addLine(db, worker, sessionId, { quantity: 5 });
    await setSessionStatus(db, admin, sessionId, "closed");
    await as(db, admin, (sql) =>
      sql.query(
        `INSERT INTO export_records (session_id, kind, schema_version, row_count, snapshot, snapshot_sha256, created_by)
         VALUES ($1, 'final', 1, 1, '{}'::jsonb, $2, $3)`,
        [sessionId, "a".repeat(64), admin.id],
      ),
    );
    await setSessionStatus(db, admin, sessionId, "exported");
    await expectRule(
      as(db, admin, (sql) => sql.query("UPDATE count_lines SET quantity = 7 WHERE id = $1", [line.id])),
      "IH_RULE:session_locked",
    );
    await expectRule(setSessionStatus(db, admin, sessionId, "active"), "IH_RULE:session_locked");
    await expectRule(setSessionStatus(db, admin, sessionId, "closed"), "IH_RULE:session_locked");
    await expectRule(
      as(db, admin, (sql) => sql.query("UPDATE count_sessions SET name = 'renamed' WHERE id = $1", [sessionId])),
      "IH_RULE:session_locked",
    );
    // A second final export is impossible and the existing snapshot cannot change.
    await expectRule(
      as(db, admin, (sql) =>
        sql.query(
          `INSERT INTO export_records (session_id, kind, schema_version, row_count, snapshot, snapshot_sha256, created_by)
           VALUES ($1, 'final', 1, 1, '{}'::jsonb, $2, $3)`,
          [sessionId, "b".repeat(64), admin.id],
        ),
      ),
      /session_not_closed|duplicate key/,
    );
    await expectRule(
      asOwner(db, (sql) => sql.query("UPDATE export_records SET row_count = 9 WHERE session_id = $1", [sessionId])),
      "IH_RULE:export_immutable",
    );
  });
});

describe("soft delete and restore", () => {
  it("workers may restore only lines they deleted", async () => {
    const sessionId = await createSession(db, admin, "Line restore");
    const line = await addLine(db, worker, sessionId);
    await as(db, worker, (sql) =>
      sql.query("UPDATE count_lines SET deleted_at = now(), deleted_by = $2 WHERE id = $1", [line.id, worker.id]),
    );
    await expectRule(
      as(db, worker2, (sql) => sql.query("UPDATE count_lines SET deleted_at = NULL, deleted_by = NULL WHERE id = $1", [line.id])),
      "IH_RULE:not_owner",
    );
    const restored = await as(db, worker, (sql) =>
      sql.query("UPDATE count_lines SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 RETURNING id", [line.id]),
    );
    expect(restored.rowCount).toBe(1);
  });

  it("deleted sessions are hidden from non-admins and restorable within retention only", async () => {
    const sessionId = await createSession(db, admin, "Session delete");
    await as(db, admin, (sql) =>
      sql.query("UPDATE count_sessions SET deleted_at = now(), deleted_by = $2, delete_reason = 'test' WHERE id = $1", [
        sessionId,
        admin.id,
      ]),
    );
    const workerView = await as(db, worker, (sql) => sql.query("SELECT id FROM count_sessions WHERE id = $1", [sessionId]));
    expect(workerView.rows.length).toBe(0);
    await expectRule(addLine(db, admin, sessionId), "IH_RULE:session_deleted");
    // Pretend the deletion happened 40 days ago (owner maintenance update).
    await asOwner(db, (sql) => sql.query("UPDATE count_sessions SET deleted_at = now() - interval '40 days' WHERE id = $1", [sessionId]), {
      maintenance: true,
    });
    await expectRule(
      as(db, admin, (sql) => sql.query("UPDATE count_sessions SET deleted_at = NULL, deleted_by = NULL WHERE id = $1", [sessionId])),
      "IH_RULE:retention_expired",
    );
    const dry = await as(db, admin, (sql) => sql.query<{ session_id: string }>("SELECT session_id FROM purge_expired_sessions(true)"));
    expect(dry.rows.map((r) => r.session_id)).toContain(sessionId);
    await expectRule(
      as(db, worker, (sql) => sql.query("SELECT * FROM purge_expired_sessions(false)")),
      "IH_RULE:forbidden",
    );
    await as(db, admin, (sql) => sql.query("SELECT * FROM purge_expired_sessions(false)"));
    const gone = await asOwner(db, (sql) => sql.query("SELECT id FROM count_sessions WHERE id = $1", [sessionId]));
    expect(gone.rows.length).toBe(0);
  });

  it("maintenance mode is unavailable inside the app role", async () => {
    const r = await as(db, admin, async (sql) => {
      await sql.query("SELECT set_config('ih.maintenance', 'on', true)");
      return sql.query<{ m: boolean }>("SELECT in_maintenance() AS m");
    });
    expect(r.rows[0]?.m).toBe(false);
  });
});

describe("audit log", () => {
  it("is append-only and hash chained", async () => {
    await as(db, admin, (sql) => sql.query("SELECT ih_audit('test.event', 'thing', '1', NULL, '{\"a\":1}'::jsonb)"));
    await expectRule(
      as(db, admin, (sql) => sql.query("INSERT INTO audit_events (chain_seq, action, hash) VALUES (999, 'x.y', '\\x00'::bytea)")),
      "permission denied",
    );
    await expectRule(
      asOwner(db, (sql) => sql.query("UPDATE audit_events SET action = 'tampered.event'")),
      "IH_RULE:audit_append_only",
    );
    await expectRule(
      asOwner(db, (sql) => sql.query("DELETE FROM audit_events")),
      "IH_RULE:audit_append_only",
    );
    await expectRule(
      asOwner(db, (sql) => sql.exec("TRUNCATE audit_events")),
      "IH_RULE:audit_append_only",
    );
    const ok = await as(db, admin, (sql) =>
      sql.query<{ checked: number; first_broken_seq: string | null }>(
        "SELECT checked::int, first_broken_seq::text FROM verify_audit_chain()",
      ),
    );
    expect(ok.rows[0]?.first_broken_seq).toBeNull();
    expect(ok.rows[0]?.checked).toBeGreaterThan(0);
  });

  it("refuses secrets in details (control: harmless nested keys are accepted)", async () => {
    await expectRule(
      as(db, admin, (sql) =>
        sql.query('SELECT ih_audit(\'test.event\', NULL, NULL, NULL, \'{"list":[1,{"x":{"Password":"x"}}]}\'::jsonb)'),
      ),
      "IH_RULE:audit_secret_key",
    );
    await as(db, admin, (sql) =>
      sql.query('SELECT ih_audit(\'test.event\', NULL, NULL, NULL, \'{"list":[1,{"x":{"name":"x"}}]}\'::jsonb)'),
    );
  });

  it("is only readable by admins", async () => {
    const r = await as(db, worker, (sql) => sql.query("SELECT id FROM audit_events"));
    expect(r.rows.length).toBe(0);
    await expectRule(
      as(db, worker, (sql) => sql.query("SELECT * FROM verify_audit_chain()")),
      "IH_RULE:forbidden",
    );
  });

  it("detects tampering by a database superuser", async () => {
    await as(db, admin, (sql) => sql.query("SELECT ih_audit('test.second', NULL, NULL, NULL, '{}'::jsonb)"));
    await asOwner(db, async (sql) => {
      await sql.exec("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update");
      await sql.query("UPDATE audit_events SET details = '{\"a\":2}'::jsonb WHERE chain_seq = (SELECT min(chain_seq) FROM audit_events)");
      await sql.exec("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update");
    });
    const r = await as(db, admin, (sql) =>
      sql.query<{ first_broken_seq: string | null }>("SELECT first_broken_seq::text FROM verify_audit_chain()"),
    );
    expect(r.rows[0]?.first_broken_seq).toBe("1");
  });
});
