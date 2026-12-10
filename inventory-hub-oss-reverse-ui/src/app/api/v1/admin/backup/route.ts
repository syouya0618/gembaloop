import { z } from "zod";
import { verifyPassword } from "@/server/auth/crypto.ts";
import { inRequest } from "@/server/db/context.ts";
import { AppError } from "@/server/errors.ts";
import { parse, rateLimit, rawRoute } from "@/server/http.ts";
import { createBackup } from "@/server/services/backup.ts";
import { audit, loadMe } from "@/server/services/common.ts";

const input = z.strictObject({ password: z.string().min(1).max(200) });

/**
 * Full backup download for administrators. The file contains password hashes and the audit
 * log, so the admin must re-enter their password, and the download is audited.
 */
export const POST = rawRoute({}, async ({ req, db, body, token, requestId }) => {
  rateLimit(req, "backup", 10, 10 * 60 * 1000);
  const { password } = parse(input, body);
  const hash = await inRequest(db, { sessionToken: token, requestId }, async (sql) => {
    const me = await loadMe(sql);
    if (!me) throw new AppError(401, "unauthenticated");
    if (me.role !== "admin") throw new AppError(403, "forbidden");
    const r = await sql.query<{ h: string | null }>("SELECT my_password_hash() AS h");
    return r.rows[0]?.h ?? null;
  });
  if (!hash || !(await verifyPassword(password, hash))) {
    throw new AppError(422, "validation", "validation", { password: "password_incorrect" });
  }
  const backup = await createBackup(db);
  await inRequest(db, { sessionToken: token, requestId }, (sql) =>
    audit({ sql, me: null, requestId }, "backup.download", { type: "backup" }, { counts: backup.counts }),
  );
  const stamp = backup.createdAt.slice(0, 16).replace(/[-:T]/g, "");
  return new Response(JSON.stringify(backup), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="inventory-hub-backup-${stamp}.json"`,
    },
  });
});
