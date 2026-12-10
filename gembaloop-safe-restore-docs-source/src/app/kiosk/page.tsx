import type { Metadata } from 'next';
import { AuthPage } from '@/client/auth-pages';

export const metadata: Metadata = { title: 'kiosk' };

export default function Page() {
  return <AuthPage mode="kiosk" />;
}
