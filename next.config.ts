import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: false,

  // Prebuilt standalone deployments ship the Prisma Client (and its query
  // engine binaries for every supported cPanel/Linux target) inside the
  // bundle, so the host never runs `prisma generate`. File tracing can miss
  // these dynamically-resolved binaries — include them explicitly.
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/.prisma/client/**",
      "./node_modules/@prisma/client/**",
      "./prisma/schema.prisma",
    ],
  },

  // ── Security headers (baseline hardening) ──
  async headers() {
    return [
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
