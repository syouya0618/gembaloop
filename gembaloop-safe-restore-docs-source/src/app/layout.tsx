import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'GembaLoop', template: '%s | GembaLoop' },
  description: 'Open-source 5S, daily work, inspection, corrective action and kaizen loop for small sites. Self-hosted.',
  applicationName: 'GembaLoop',
  manifest: '/manifest.webmanifest',
  robots: { index: false, follow: false },
  icons: { icon: [{ url: '/icons/icon.svg', type: 'image/svg+xml' }], apple: [{ url: '/icons/apple-touch-icon.png' }] },
  appleWebApp: { capable: true, title: 'GembaLoop', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#090e0c' },
    { media: '(prefers-color-scheme: light)', color: '#f2f5f3' },
  ],
};

// Runs before first paint so the chosen theme never flashes. Allowed by the CSP through the per-request nonce.
const themeScript = `(function(){try{var t=localStorage.getItem('gl.theme')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';var l=localStorage.getItem('gl.locale');if(l==='ja'||l==='en')document.documentElement.lang=l;}catch(e){document.documentElement.dataset.theme='dark';}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="ja" data-theme="dark" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
