import type { NextConfig } from "next";
import { readFileSync } from "node:fs";

const isDev = process.env.NODE_ENV === "development";
const stickersEnabled = process.env.NEXT_PUBLIC_FEATURE_STICKERS !== "false";
// Shown under Settings → Status: the web app's version and when it was built.
const { version: appVersion } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

const nextConfig: NextConfig = {
  output: isDev ? undefined : 'export',
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || '',
  env: {
    NEXT_PUBLIC_FEATURE_STICKERS: stickersEnabled ? "true" : "false",
    NEXT_PUBLIC_APP_VERSION: appVersion,
    NEXT_PUBLIC_BUILD_TIME: new Date().toISOString(),
  },
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
  // In dev, proxy /api and /ws to the local Rust backend.
  // Ignored in production builds (output: export has no server).
  ...(isDev && {
    async rewrites() {
      const backend = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";
      return [
        { source: "/api/:path*", destination: `${backend}/api/:path*` },
        { source: "/ws", destination: `${backend}/ws` },
      ];
    },
  }),
  allowedDevOrigins: [
    '192.168.68.63'
  ]
};

export default nextConfig;
