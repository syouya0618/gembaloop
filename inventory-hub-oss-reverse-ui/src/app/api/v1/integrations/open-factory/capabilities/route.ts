import { openFactoryGet, rejectMethod } from "@/server/open-factory-http.ts";
export const dynamic = "force-dynamic";
export const GET = openFactoryGet("capabilities");
export {
  rejectMethod as HEAD,
  rejectMethod as OPTIONS,
  rejectMethod as POST,
  rejectMethod as PUT,
  rejectMethod as PATCH,
  rejectMethod as DELETE,
};
