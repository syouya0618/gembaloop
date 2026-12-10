import { redirect } from "next/navigation";
import { getEntryState } from "@/server/page-context.ts";

export const dynamic = "force-dynamic";

/** Entry point: sends visitors to the demo welcome page, setup, sign-in or the app. */
export default async function Home() {
  const state = await getEntryState();
  if (state.kind === "demo-only") redirect("/welcome");
  if (state.kind === "setup") redirect("/setup");
  if (state.kind === "login") redirect("/login");
  if (state.kind === "app") redirect("/app");
  redirect(`/welcome?error=${state.code}`);
}
