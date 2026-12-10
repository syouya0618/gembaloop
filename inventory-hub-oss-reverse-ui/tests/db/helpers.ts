import { randomUUID } from "node:crypto";
import { tokenHash } from "../../src/server/auth/crypto.ts";
import { asOwner, inRequest } from "../../src/server/db/context.ts";
import { migrate } from "../../src/server/db/migrate.ts";
import { PgliteDatabase } from "../../src/server/db/pglite-driver.ts";
import type { Database, Sql } from "../../src/server/db/types.ts";

export type Role = "admin" | "worker" | "viewer";

export interface TestUser {
  id: string;
  token: string;
  role: Role;
  login: string;
}

/** A fresh, fully migrated in-memory PostgreSQL (PGlite). */
export async function createTestDb(): Promise<Database> {
  const db = await PgliteDatabase.open("memory");
  await migrate(db);
  return db;
}

// Shape-valid placeholder; tests that need real password checks use hashPassword().
const FAKE_HASH = `scrypt$32768$8$1$${"A".repeat(22)}$${"B".repeat(43)}`;

let counter = 0;

export async function createUser(db: Database, role: Role, options: { status?: string; login?: string } = {}) {
  counter += 1;
  const login = options.login ?? `${role}${counter}`;
  const token = `test-token-${randomUUID()}`;
  const id = await asOwner(db, async (sql) => {
    const r = await sql.query<{ id: string }>(
      "INSERT INTO app_users (login_id, display_name, role, status, password_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id",
      [login, `${role} ${counter}`, role, options.status ?? "active", FAKE_HASH],
    );
    const userId = r.rows[0]?.id;
    if (!userId) throw new Error("user insert failed");
    await sql.query("INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [
      tokenHash(token),
      userId,
    ]);
    return userId;
  });
  return { id, token, role, login } satisfies TestUser;
}

export function as<T>(db: Database, user: TestUser | null, fn: (sql: Sql) => Promise<T>): Promise<T> {
  return inRequest(db, { sessionToken: user?.token ?? null, requestId: `test-${randomUUID()}` }, fn);
}

export async function createSession(db: Database, admin: TestUser, name = "Test session"): Promise<string> {
  return as(db, admin, async (sql) => {
    const r = await sql.query<{ id: string }>("INSERT INTO count_sessions (name, created_by) VALUES ($1, $2) RETURNING id", [
      name,
      admin.id,
    ]);
    const id = r.rows[0]?.id;
    if (!id) throw new Error("session insert failed");
    return id;
  });
}

export async function addLine(
  db: Database,
  user: TestUser,
  sessionId: string,
  values: { sku?: string; name?: string; quantity?: number | null; location?: string | null; requestId?: string } = {},
): Promise<{ id: string; version: number }> {
  return as(db, user, async (sql) => {
    const r = await sql.query<{ id: string; version: number }>(
      `INSERT INTO count_lines (session_id, sku, name, unit, quantity, location, client_request_id, created_by)
       VALUES ($1, $2, $3, 'pcs', $4, $5, $6, $7) RETURNING id, version`,
      [
        sessionId,
        values.sku ?? "SKU-1",
        values.name ?? "Widget",
        values.quantity === undefined ? 1 : values.quantity,
        values.location ?? "A-01",
        values.requestId ?? null,
        user.id,
      ],
    );
    const row = r.rows[0];
    if (!row) throw new Error("line insert failed");
    return row;
  });
}

export async function setSessionStatus(db: Database, admin: TestUser, sessionId: string, status: string) {
  return as(db, admin, (sql) => sql.query("UPDATE count_sessions SET status = $2 WHERE id = $1", [sessionId, status]));
}

export async function expectRule(promise: Promise<unknown>, pattern: RegExp | string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const ok = typeof pattern === "string" ? message.includes(pattern) : pattern.test(message);
    if (!ok) throw new Error(`Expected error matching ${String(pattern)} but got: ${message}`);
    return;
  }
  throw new Error(`Expected error matching ${String(pattern)} but the operation succeeded`);
}
