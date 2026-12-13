import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Loaded only when DATABASE_URL is set; keep it out of the bundle.
  serverExternalPackages: ["pg"],
  transpilePackages: [
    "@agent-passport/contracts",
    "@agent-passport/core",
    "@agent-passport/sdk",
  ],
};

export default nextConfig;
