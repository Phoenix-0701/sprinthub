import type { NextConfig } from "next";

// Back-end NestJS chạy ở cổng 3001. Front-end gọi /api/v1/... trên cùng
// origin, Next chuyển tiếp sang back-end nên không cần cấu hình CORS.
const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:3001";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [
      { source: "/api/v1/:path*", destination: `${API_ORIGIN}/api/v1/:path*` },
    ];
  },
};

export default nextConfig;
