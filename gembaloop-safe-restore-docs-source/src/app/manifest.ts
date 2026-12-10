import type { MetadataRoute } from 'next';

/** PWA manifest (served as /manifest.webmanifest). Installable on iPad / Android / iPhone / desktop browsers. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'GembaLoop',
    short_name: 'GembaLoop',
    description: '5S, daily work, inspections, corrective actions and kaizen in one loop.',
    start_url: '/app',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#090e0c',
    theme_color: '#090e0c',
    lang: 'ja',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
    shortcuts: [
      { name: '作業・点検 / Tasks', url: '/app/tasks' },
      { name: '是正・改善 / Improvements', url: '/app/improvements' },
    ],
  };
}
