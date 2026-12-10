import { workspaceInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { getWorkspace, updateWorkspace } from "@/server/services/workspace.ts";

export const GET = route({ auth: "user" }, async ({ ctx }) => ({ workspace: await getWorkspace(ctx) }));

export const PATCH = route({ auth: "user" }, async ({ ctx, body }) => ({
  workspace: await updateWorkspace(ctx, parse(workspaceInput, body)),
}));
