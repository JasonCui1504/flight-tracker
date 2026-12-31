import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  headers: async () => [{ source: "/map.json", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] }, { source: "/history/:file*.json", headers: [{ key: "Cache-Control", value: "public, max-age=86400" }] }],
};

export default nextConfig;
