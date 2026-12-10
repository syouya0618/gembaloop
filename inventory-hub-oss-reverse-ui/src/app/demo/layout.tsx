import { AppRoot } from "@/components/app/app-root.tsx";
import { getPreferences } from "@/server/page-context.ts";

export const dynamic = "force-dynamic";

/** Demo mode: fictional data stored in this browser only. No account, no database, no API calls. */
export default async function DemoLayout({ children }: { children: React.ReactNode }) {
  const prefs = await getPreferences();
  return (
    <>
      <AppRoot mode="demo" initial={null} initialLocale={prefs.locale} initialTheme={prefs.theme} />
      {children}
    </>
  );
}
