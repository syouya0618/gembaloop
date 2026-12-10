import { changePasswordInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { changePassword } from "@/server/services/users.ts";

export const POST = route({ auth: "user" }, async ({ ctx, body }) => {
  await changePassword(ctx, parse(changePasswordInput, body));
  return { ok: true };
});
