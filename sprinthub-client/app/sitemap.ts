import type { MetadataRoute } from "next";
import type { Page, RaceListItem } from "@/lib/races";
import { SITE_URL, publicApi } from "@/lib/site";

export const revalidate = 3600;

/** Các trang công khai và mọi giải đang mở, đang chạy hoặc đã xong. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const lists = await Promise.all(["APPROVED", "RUNNING", "FINISHED"].map((s) => publicApi<Page<RaceListItem>>(`/public/races?limit=100&status=${s}`)));
  const races = lists.flatMap((l) => l?.items ?? []);
  return [
    ...["", "/giai", "/ket-qua", "/tra-cuu", "/tro-giup", "/dieu-khoan", "/bao-mat"].map((p) => ({ url: `${SITE_URL}${p}` })),
    ...races.map((r) => ({ url: `${SITE_URL}/giai/${r.maGiai}` })),
  ];
}
