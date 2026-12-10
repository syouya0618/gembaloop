import { profileInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { updateProfile } from "@/server/services/users.ts";
import { getWorkspace } from "@/server/services/workspace.ts";

export const GET = route({ auth: "user" }, async ({ ctx }) => ({ me: ctx.me, workspace: await getWorkspace(ctx) }));

export const PATCH = route({ auth: "user" }, async ({ ctx, body }) => ({ me: await updateProfile(ctx, parse(profileInput, body)) }));
