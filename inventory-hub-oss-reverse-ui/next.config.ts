import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Database drivers run as plain Node.js modules (PGlite loads its own WebAssembly files).
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // Migrations are read from db/migrations at runtime.
  outputFileTracingIncludes: { "/**": ["./db/migrations/**"] },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default config;
