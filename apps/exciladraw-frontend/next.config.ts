import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // the badge sits on top of the zoom controls
  devIndicators: false,
  reactCompiler: true,
  // @repo/common is published as TypeScript source, so Next has to compile it
  // alongside the app rather than treating it as a prebuilt dependency
  transpilePackages: ["@repo/common"],
};

export default nextConfig;
