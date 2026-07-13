import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: "/ics",
  typescript: {
    // Type errors are checked in dev; skip during Docker build for speed
    ignoreBuildErrors: true,
  },
};

export default nextConfig;
