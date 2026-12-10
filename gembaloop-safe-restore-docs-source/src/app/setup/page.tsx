import type { Metadata } from 'next';
import { AuthPage } from '@/client/auth-pages';

export const metadata: Metadata = { title: 'setup' };

export default function Page() {
  return <AuthPage mode="setup" />;
}
