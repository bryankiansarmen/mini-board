import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Upgrades are planned work, so `next dev` and `next build` do not prompt
  // coding agents to start one.
  experimental: { agentUpgrade: false },
};

export default nextConfig;
