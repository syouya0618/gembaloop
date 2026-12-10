import { route } from "@/server/http.ts";
import { listInvitations, listUsers } from "@/server/services/users.ts";

export const GET = route({ auth: "user" }, async ({ ctx }) => ({
  users: await listUsers(ctx),
  invitations: await listInvitations(ctx),
}));
