import { resolve } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = process.env.CAMPUS_ALIYUN === "1" ? {
  output: "standalone",
  experimental: { cpus: 1 },
  webpack(config, { webpack }) {
    config.plugins.push(new webpack.NormalModuleReplacementPlugin(
      /^@\/lib\/runtime\/bindings$/,
      resolve("lib/runtime/aliyun-bindings.ts"),
    ));
    return config;
  },
} : {};

export default nextConfig;
