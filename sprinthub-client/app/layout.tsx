import type { Metadata } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import Providers from "./providers";
import "./globals.css";

const font = Be_Vietnam_Pro({
  variable: "--font-be-vietnam",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700", "800", "900"],
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Sprinthub", template: "%s · Sprinthub" },
  description: "Sprinthub: tìm giải chạy, đăng ký, theo dõi VĐV và xem kết quả.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={font.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
