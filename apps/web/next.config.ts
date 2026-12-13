import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@agent-passport/contracts",
    "@agent-passport/core",
    "@agent-passport/sdk",
  ],
};

export default nextConfig;
