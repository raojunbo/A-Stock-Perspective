import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/workbench/docs": ["./content/**/*"],
    "/workbench/docs/[slug]": ["./content/**/*"],
  },
};

export default nextConfig;