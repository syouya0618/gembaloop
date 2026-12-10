import type { Metadata } from 'next';
import { AuthPage } from '@/client/auth-pages';

export const metadata: Metadata = { title: 'login' };

export default function Page() {
  return <AuthPage mode="login" />;
}
