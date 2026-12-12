import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  ...(process.env.STATIC_EXPORT === "1" ? {output: "export" as const} : {}),
};

export default config;
