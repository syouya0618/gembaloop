import type { Metadata } from 'next';
import { AppRoot } from '@/client/root';

export const metadata: Metadata = { title: 'Demo' };

/**
 * /demo — the full application running against a database inside the browser (no sign-up, synthetic data,
 * no server API calls). It renders the very same screens and executes the very same operations as /app.
 */
export default function DemoPage() {
  return <AppRoot mode="demo" initialLocale="ja" />;
}
