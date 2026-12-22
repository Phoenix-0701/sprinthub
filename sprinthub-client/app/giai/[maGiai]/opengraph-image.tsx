import { OG_SIZE, ogImage } from "@/lib/og";
import { raceCard } from "@/lib/site";

export const alt = "SprintHub";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ maGiai: string }> }) {
  const r = await raceCard((await params).maGiai);
  if (!r) return ogImage({ title: "Hệ thống điều hành giải chạy", lines: [], seed: "SprintHub", place: null });
  return ogImage({ title: r.name, lines: [[r.date, r.dists].filter(Boolean).join("  |  "), r.place ?? ""], seed: r.name, place: r.place });
}
