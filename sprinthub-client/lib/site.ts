import type { Metadata } from "next";
import { cookies } from "next/headers";
import { fmtDate } from "./format";
import type { RaceDetail } from "./races";

/** Địa chỉ công khai của trang, dùng cho ảnh chia sẻ, robots và sitemap. Vercel tự điền VERCEL_PROJECT_PRODUCTION_URL. */
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:3001";

export const isEnglish = async () => (await cookies()).get("lang")?.value === "en";

/** Tiêu đề tab của một khu: `export const generateMetadata = () => titled("Kết quả", "Results")`. */
export async function titled(vi: string, en: string): Promise<Metadata> {
  return { title: (await isEnglish()) ? en : vi };
}

/**
 * Gọi API công khai từ máy chủ Next (thẻ chia sẻ, sitemap). Trả null khi back-end đang ngủ hoặc lỗi:
 * thông tin chia sẻ thiếu một lần thì được, nhưng trang không được chờ theo.
 */
export async function publicApi<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/v1${path}`, { signal: AbortSignal.timeout(5000), next: { revalidate: 300 } });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/**
 * Giải và các thông tin ngắn để chia sẻ. Tính lại ở đây vì lib/races.ts là mã phía trình duyệt,
 * máy chủ Next không gọi được hàm trong đó.
 */
export async function raceCard(maGiai: string) {
  const r = await publicApi<RaceDetail>(`/public/races/${encodeURIComponent(maGiai)}`);
  if (!r) return null;
  const dists = r.cuLy.filter((d) => !d.huyLuc).sort((a, b) => Number(a.chieuDaiKm) - Number(b.chieuDaiKm)).map((d) => d.tenCuLy).join(", ");
  return { name: r.tenGiai, place: r.diaDiem, date: fmtDate(r.thoiGianToChuc), dists };
}
