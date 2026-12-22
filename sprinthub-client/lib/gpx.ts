/** Đọc tuyến đường từ tệp GPX. Dùng ở trang lập giải (đặt tọa độ trạm) và ở bản đồ tuyến công khai. */

export type TrackPoint = { lat: number; lon: number; ele: number | null };
/** `acc[i]` là quãng đường cộng dồn (km) từ điểm đầu tới `pts[i]`, đo theo tọa độ. */
export type Track = { pts: TrackPoint[]; acc: number[] };

/** Các điểm trkpt hoặc rtept, kèm độ cao nếu tệp có thẻ ele. */
export function gpxTrack(text: string): Track {
  const pts = [...text.matchAll(/<(trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)]
    .map((m) => {
      const lat = Number(/lat=["']([-\d.]+)["']/.exec(m[2])?.[1]);
      const lon = Number(/lon=["']([-\d.]+)["']/.exec(m[2])?.[1]);
      const ele = /<ele>\s*([-\d.]+)\s*<\/ele>/.exec(m[3] ?? "")?.[1];
      return { lat, lon, ele: ele === undefined ? null : Number(ele) };
    })
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  const rad = (x: number) => (x * Math.PI) / 180;
  const acc = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
    acc.push(acc[i - 1] + 2 * 6371 * Math.asin(Math.sqrt(h)));
  }
  return { pts, acc };
}

/** Điểm trên tuyến tại km thứ `km`, tỉ lệ theo chiều dài công bố `total` của cự ly. */
export function pointAt({ pts, acc }: Track, km: number, total: number): TrackPoint | null {
  if (!pts.length) return null;
  const want = Math.min(Math.max(km / (total || 1), 0), 1) * acc[acc.length - 1];
  const i = acc.findIndex((v) => v >= want);
  if (i <= 0) return i === 0 ? pts[0] : pts[pts.length - 1];
  const a = pts[i - 1], b = pts[i];
  const t = (want - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
  const mix = (x: number, y: number) => x + (y - x) * t;
  return { lat: mix(a.lat, b.lat), lon: mix(a.lon, b.lon), ele: a.ele === null || b.ele === null ? null : mix(a.ele, b.ele) };
}

/** Tọa độ gửi lên API cho một trạm (6 chữ số thập phân). */
export function stationAt(track: Track, km: number, total: number) {
  const p = pointAt(track, km, total);
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return { viDo: r(p?.lat ?? 0), kinhDo: r(p?.lon ?? 0) };
}

/** Phần tuyến đã chạy, từ vạch xuất phát tới km thứ `km`. */
export function trackUntil(track: Track, km: number, total: number): TrackPoint[] {
  const end = pointAt(track, km, total);
  if (!end || km <= 0) return [];
  const want = Math.min(km / (total || 1), 1) * track.acc[track.acc.length - 1];
  return [...track.pts.filter((_, i) => track.acc[i] < want), end];
}

/**
 * Mặt cắt độ cao: `n` điểm cách đều theo km công bố, kèm tổng leo.
 * Tổng leo chỉ cộng khi đã lên hơn 3 m so với chỗ thấp gần nhất, để nhiễu GPS không bị tính là dốc.
 * null nếu tệp không có độ cao.
 */
export function elevation(track: Track, total: number, n = 160) {
  if (track.pts.length < 2 || track.pts.some((p) => p.ele === null || !Number.isFinite(p.ele))) return null;
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const km = (total * i) / n;
    return { km, ele: pointAt(track, km, total)!.ele! };
  });
  const all = track.pts.map((p) => p.ele!);
  let gain = 0, low = all[0];
  for (const e of all) {
    if (e < low) low = e;
    else if (e - low >= 3) {
      gain += e - low;
      low = e;
    }
  }
  return { pts, min: Math.min(...all), max: Math.max(...all), gain: Math.round(gain) };
}

/** Nội dung GPX từ tệp vừa chọn hoặc từ data URL mà API-13, API-15 trả về. */
export async function gpxText(file: File | null, dataUrl: string | null) {
  if (file) return file.text();
  return gpxFromDataUrl(dataUrl);
}

export function gpxFromDataUrl(dataUrl: string | null | undefined) {
  if (!dataUrl?.startsWith("data:")) return "";
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(dataUrl.split(",", 2)[1]), (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
}

/** Ghi chú nguồn dữ liệu trong metadata của tệp GPX (ví dụ dữ liệu OpenStreetMap phải ghi công). */
export function gpxSource(text: string) {
  const d = /<metadata>[\s\S]*?<desc>([\s\S]*?)<\/desc>[\s\S]*?<\/metadata>/.exec(text)?.[1] ?? "";
  const plain = d.replace(/^<!\[CDATA\[|\]\]>$/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  return plain.trim().slice(0, 200);
}
