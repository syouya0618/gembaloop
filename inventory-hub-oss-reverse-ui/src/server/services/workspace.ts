import type { z } from "zod";
import type { CustomField, WorkspaceSettings } from "../../domain/types.ts";
import type { workspaceInput } from "../../domain/validation.ts";
import { AppError, conflict } from "../errors.ts";
import { audit, type Ctx, requireRole, requireUser } from "./common.ts";

export async function getWorkspace(ctx: Ctx): Promise<WorkspaceSettings> {
  requireUser(ctx);
  const r = await ctx.sql.query<{
    name: string;
    default_locale: "ja" | "en";
    retention_days: number;
    custom_fields: CustomField[];
    version: number;
  }>("SELECT name, default_locale, retention_days, custom_fields, version FROM workspace WHERE id = 1");
  const row = r.rows[0];
  if (!row) throw new AppError(500, "internal");
  return {
    name: row.name,
    defaultLocale: row.default_locale,
    retentionDays: row.retention_days,
    customFields: Array.isArray(row.custom_fields) ? row.custom_fields : [],
    version: row.version,
  };
}

export async function updateWorkspace(ctx: Ctx, input: z.infer<typeof workspaceInput>): Promise<WorkspaceSettings> {
  requireRole(ctx, "admin");
  const before = await getWorkspace(ctx);
  const r = await ctx.sql.query(
    `UPDATE workspace SET name = $1, default_locale = $2, retention_days = $3, custom_fields = $4::jsonb
      WHERE id = 1 AND version = $5`,
    [input.name, input.defaultLocale, input.retentionDays, JSON.stringify(input.customFields), input.expectedVersion],
  );
  if (r.rowCount === 0) throw conflict("version_conflict", { current: before });
  await audit(
    ctx,
    "workspace.update",
    { type: "workspace", id: "1" },
    {
      before: {
        name: before.name,
        default_locale: before.defaultLocale,
        retention_days: before.retentionDays,
        custom_fields: before.customFields,
      },
      after: {
        name: input.name,
        default_locale: input.defaultLocale,
        retention_days: input.retentionDays,
        custom_fields: input.customFields,
      },
    },
  );
  return getWorkspace(ctx);
}
