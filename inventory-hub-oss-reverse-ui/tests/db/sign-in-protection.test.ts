import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../../src/server/auth/crypto.ts";
import { asOwner, inRequest } from "../../src/server/db/context.ts";
import type { Database } from "../../src/server/db/types.ts";
import { toAppError } from "../../src/server/errors.ts";
import { login, MAX_FAILURES } from "../../src/server/services/auth.ts";
import { loadMe } from "../../src/server/services/common.ts";
import { changePassword } from "../../src/server/services/users.ts";
import { createTestDb } from "./helpers.ts";

let db: Database;
const meta = { userAgent: "vitest", ttlHours: 1 };

beforeAll(async () => {
  db = await createTestDb();
  const hash = await hashPassword("right password 1");
  await asOwner(db, async (sql) => {
    await sql.query("INSERT INTO app_users (login_id, display_name, role, password_hash) VALUES ('alice', 'Alice', 'worker', $1)", [hash]);
    await sql.query("INSERT INTO app_users (login_id, display_name, role, password_hash) VALUES ('bob', 'Bob', 'worker', $1)", [hash]);
  });
});
afterAll(async () => db.close());

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return toAppError(e).code;
  }
}

describe("sign-in protection", () => {
  it("locks a login id after repeated failures, even for the correct password; other ids are unaffected", async () => {
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      expect(await code(login(db, "t", { loginId: "alice", password: `wrong ${i}` }, meta))).toBe("invalid_credentials");
    }
    expect(await code(login(db, "t", { loginId: "alice", password: "right password 1" }, meta))).toBe("too_many_attempts");
    expect(await code(login(db, "t", { loginId: "bob", password: "right password 1" }, meta))).toBe("ok");
  });

  it("changing the password revokes the user's other sessions but keeps the current one", async () => {
    const first = await login(db, "t", { loginId: "bob", password: "right password 1" }, meta);
    const second = await login(db, "t", { loginId: "bob", password: "right password 1" }, meta);
    await inRequest(db, { sessionToken: second.token, requestId: "t" }, async (sql) => {
      const me = await loadMe(sql);
      await changePassword({ sql, me, requestId: "t" }, { currentPassword: "right password 1", newPassword: "new password 22" });
    });
    const meFirst = await inRequest(db, { sessionToken: first.token, requestId: "t" }, (sql) => loadMe(sql));
    const meSecond = await inRequest(db, { sessionToken: second.token, requestId: "t" }, (sql) => loadMe(sql));
    expect(meFirst).toBeNull();
    expect(meSecond?.loginId).toBe("bob");
    expect(await code(login(db, "t", { loginId: "bob", password: "right password 1" }, meta))).toBe("invalid_credentials");
    expect(await code(login(db, "t", { loginId: "bob", password: "new password 22" }, meta))).toBe("ok");
  });

  it("a wrong current password does not change anything", async () => {
    const s = await login(db, "t", { loginId: "bob", password: "new password 22" }, meta);
    const result = await code(
      inRequest(db, { sessionToken: s.token, requestId: "t" }, async (sql) => {
        const me = await loadMe(sql);
        await changePassword({ sql, me, requestId: "t" }, { currentPassword: "nope nope nope", newPassword: "another password 3" });
      }),
    );
    expect(result).toBe("validation");
    expect(await code(login(db, "t", { loginId: "bob", password: "new password 22" }, meta))).toBe("ok");
  });
});
