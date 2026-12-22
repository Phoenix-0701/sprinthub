import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import { cookies } from "next/headers";
import type { Lang } from "@/lib/i18n";
import { SITE_URL } from "@/lib/site";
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

const langOf = async (): Promise<Lang> => ((await cookies()).get("lang")?.value === "en" ? "en" : "vi");

export async function generateMetadata(): Promise<Metadata> {
  const en = (await langOf()) === "en";
  const description = en
    ? "SprintHub: find races, register, track runners and see results."
    : "SprintHub: tìm giải chạy, đăng ký, theo dõi VĐV và xem kết quả.";
  return {
    metadataBase: new URL(SITE_URL),
    title: { default: "SprintHub", template: "%s · SprintHub" },
    description,
    openGraph: { title: "SprintHub", description, type: "website", siteName: "SprintHub", locale: en ? "en_US" : "vi_VN" },
    twitter: { card: "summary_large_image" },
  };
}

export const viewport: Viewport = { themeColor: "#0F1A36" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await langOf();
  return (
    <html lang={lang} className={`${body.variable} ${display.variable}`}>
      <body>
        <Providers lang={lang}>{children}</Providers>
      </body>
    </html>
  );
}
