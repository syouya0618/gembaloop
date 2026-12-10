import type { Metadata } from 'next';
import { AuthPage } from '@/client/auth-pages';

export const metadata: Metadata = { title: 'signup' };

export default function Page() {
  return <AuthPage mode="signup" />;
}
