import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth-forms.tsx";
import { getEntryState, getPreferences } from "@/server/page-context.ts";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const state = await getEntryState();
  if (state.kind === "demo-only") redirect("/welcome");
  if (state.kind === "setup") redirect("/setup");
  if (state.kind === "app") redirect("/app");
  if (state.kind === "error") redirect(`/welcome?error=${state.code}`);
  const { locale } = await getPreferences(state.info.defaultLocale);
  return <LoginForm locale={locale} workspaceName={state.info.workspaceName} />;
}
