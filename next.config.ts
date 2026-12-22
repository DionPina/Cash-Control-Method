import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  reactCompiler: true,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
