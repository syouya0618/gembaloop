import { redirect } from "next/navigation";
import { AppRoot } from "@/components/app/app-root.tsx";
import { getConfig } from "@/server/config.ts";
import { getEntryState, getPreferences, preferredLocale } from "@/server/page-context.ts";

export const dynamic = "force-dynamic";

/** Shared (server) mode. Authentication is checked on the server before anything renders. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const state = await getEntryState();
  if (state.kind === "demo-only") redirect("/welcome");
  if (state.kind === "setup") redirect("/setup");
  if (state.kind === "login") redirect("/login");
  if (state.kind === "error") redirect(`/welcome?error=${state.code}`);
  const prefs = await getPreferences(state.info.defaultLocale);
  return (
    <>
      <AppRoot
        mode="live"
        initial={state.boot}
        initialLocale={preferredLocale(null, prefs.locale)}
        initialTheme={prefs.theme}
        publicOrigin={getConfig().PUBLIC_ORIGIN ?? null}
      />
      {children}
    </>
  );
}
