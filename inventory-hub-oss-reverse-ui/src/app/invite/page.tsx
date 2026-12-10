import { TokenForm } from "@/components/auth-forms.tsx";
import { getPreferences } from "@/server/page-context.ts";

export const dynamic = "force-dynamic";

export default async function InvitePage() {
  const { locale } = await getPreferences();
  return <TokenForm locale={locale} kind="invite" />;
}
