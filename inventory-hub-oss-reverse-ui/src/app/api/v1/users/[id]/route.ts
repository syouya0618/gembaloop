import { userUpdateInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { createPasswordReset, updateUser } from "@/server/services/users.ts";

export const PATCH = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  user: await updateUser(ctx, parse(uuid, params.id), parse(userUpdateInput, body)),
}));

/** POST creates a one-time password reset link for the user (admin only). */
export const POST = route({ auth: "user" }, async ({ ctx, params }) => createPasswordReset(ctx, parse(uuid, params.id)));
