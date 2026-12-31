import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  headers: async () => [{ source: "/map.json", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] }],
};

export default nextConfig;
