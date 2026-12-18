import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import Providers from "./providers";
import "./globals.css";

// Barlow lấy cảm hứng từ chữ trên biển báo đường cao tốc: hợp với ý "đường chạy được cắm mốc".
const body = Barlow({
  variable: "--font-body",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});
// Bản hẹp dùng cho tiêu đề, nút và mọi con số lớn (BIB, giờ, cột mốc).
const display = Barlow_Condensed({
  variable: "--font-display",
  subsets: ["latin", "vietnamese"],
  weight: ["600", "700", "800", "900"],
  style: ["normal", "italic"],
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Sprinthub", template: "%s · Sprinthub" },
  description: "Sprinthub: tìm giải chạy, đăng ký, theo dõi VĐV và xem kết quả.",
};

export const viewport: Viewport = { themeColor: "#0F1A36" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={`${body.variable} ${display.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
