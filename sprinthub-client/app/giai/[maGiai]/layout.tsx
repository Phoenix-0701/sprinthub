import type { Metadata } from "next";
import { isEnglish, raceCard } from "@/lib/site";

/** Tên giải trên tab trình duyệt và trong phần xem trước khi chia sẻ link (ảnh ở opengraph-image.tsx). */
export async function generateMetadata({ params }: { params: Promise<{ maGiai: string }> }): Promise<Metadata> {
  const { maGiai } = await params;
  const [r, en] = await Promise.all([raceCard(maGiai), isEnglish()]);
  if (!r) return {};
  const description = [r.date, r.place, r.dists, en ? "Register and follow the race on SprintHub" : "Đăng ký và theo dõi giải trên SprintHub"].filter(Boolean).join(". ") + ".";
  return {
    title: r.name,
    description,
    openGraph: { title: r.name, description, type: "website", siteName: "SprintHub", locale: en ? "en_US" : "vi_VN", url: `/giai/${maGiai}` },
    twitter: { card: "summary_large_image" },
  };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
