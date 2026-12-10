import type { Metadata } from 'next';
import { AuthPage } from '@/client/auth-pages';

export const metadata: Metadata = { title: 'invite', referrer: 'no-referrer' };

/** One-time link. The token is only ever sent to our own API in a POST body. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <AuthPage mode="invite" token={token} />;
}
