import type { MetadataRoute } from "next";

/** Cho phép thêm SprintHub ra màn hình chính điện thoại (nhân viên quầy, trạm). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SprintHub",
    short_name: "SprintHub",
    description: "Tìm giải chạy, đăng ký, theo dõi VĐV và xem kết quả.",
    start_url: "/",
    display: "standalone",
    background_color: "#0F1A36",
    theme_color: "#0F1A36",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
