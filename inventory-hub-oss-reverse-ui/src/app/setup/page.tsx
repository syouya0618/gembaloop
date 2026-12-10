import { redirect } from "next/navigation";
import { SetupForm } from "@/components/auth-forms.tsx";
import { getEntryState, getPreferences } from "@/server/page-context.ts";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const state = await getEntryState();
  if (state.kind === "demo-only") redirect("/welcome");
  if (state.kind === "error") redirect(`/welcome?error=${state.code}`);
  if (state.kind !== "setup") redirect("/login");
  const { locale } = await getPreferences();
  return <SetupForm locale={locale} />;
}
