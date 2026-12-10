import type { Metadata } from 'next';
import { AppRoot } from '@/client/root';

export const metadata: Metadata = { title: 'App' };
export const dynamic = 'force-dynamic';

/** /app — the signed-in application shell. Data access goes through the authenticated API only. */
export default function AppPage() {
  return <AppRoot mode="http" initialLocale="ja" />;
}
