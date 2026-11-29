import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: false,

  // ── Zero-install standalone deployment ──
  // Prisma Client is loaded at runtime from node_modules, so it must stay
  // external (not bundled), and the traced standalone output must include
  // the generated client with EVERY query-engine binary from binaryTargets.
  // File tracing only follows the "native" engine; this glob pulls in the
  // Linux engines too, so the deploy package runs on any cPanel/Linux host
  // without installing Prisma or running prisma generate.
  serverExternalPackages: ["@prisma/client", ".prisma/client"],
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/.prisma/client/**",
      "./node_modules/@prisma/client/**",
    ],
    "/": [
      "./node_modules/.prisma/client/**",
      "./node_modules/@prisma/client/**",
    ],
  },

  // ── SEO: single canonical host (non-www → www, permanent 301) ──
  // Consolidates crawl signals on https://www.vilasento.ir; works in
  // standalone output and is safe to keep alongside any host-level redirect.
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "vilasento.ir" }],
        destination: "https://www.vilasento.ir/:path*",
        permanent: true,
      },
    ];
  },

  // ── Security headers (baseline hardening) ──
  async headers() {
    return [
      {
        // SEO hardening: API endpoints never belong in the index. robots.txt
        // already disallows /api/; this header is defense in depth.
        source: "/api/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
          { key: "X-DNS-Prefetch-Control", value: "on" },
        ],
      },
    ];
  },

  // experimental: {
  //   cpus: 16,
  // },

  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
