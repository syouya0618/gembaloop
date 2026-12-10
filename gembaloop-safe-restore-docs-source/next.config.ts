import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The Docker image uses the self-contained "standalone" output; `pnpm build && pnpm start` uses the normal one.
  output: process.env.GL_STANDALONE === '1' ? 'standalone' : undefined,
  poweredByHeader: false,
  reactStrictMode: true,
  // pg / sharp / pglite(node build) must stay external to the server bundle.
  serverExternalPackages: ['pg', 'sharp'],
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/pglite/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ];
  },
};

export default nextConfig;
