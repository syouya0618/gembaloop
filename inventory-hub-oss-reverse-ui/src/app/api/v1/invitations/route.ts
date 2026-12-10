import { invitationInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { createInvitation, listInvitations } from "@/server/services/users.ts";

export const GET = route({ auth: "user" }, async ({ ctx }) => ({ invitations: await listInvitations(ctx) }));

export const POST = route({ auth: "user" }, async ({ ctx, body }) => createInvitation(ctx, parse(invitationInput, body)));
