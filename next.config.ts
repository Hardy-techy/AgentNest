import type { NextConfig } from "next";

const config: NextConfig = {
  ...(process.env.NEXT_PUBLIC_AGENTNEST_CHAIN_ID === "1990"
    ? { distDir: ".next-mainnet" }
    : {}),
  serverExternalPackages: ["eve", "solc"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};
export default config;
