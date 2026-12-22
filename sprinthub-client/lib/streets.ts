import { pointAt, type Track } from "./gpx";
import type { Via } from "./route-info";

/**
 * Tra tên đường và địa điểm ở Việt Nam qua Nominatim của OpenStreetMap, chỉ khi ban tổ chức bấm nút.
 * Quy định sử dụng: tối đa 1 lượt mỗi giây, không tự gợi ý khi đang gõ, phải ghi công.
 * https://operations.osmfoundation.org/policies/nominatim/
 */
const BASE = "https://nominatim.openstreetmap.org";
let last = 0;
async function ask<T>(path: string): Promise<T> {
  const wait = Math.max(0, last + 1100 - Date.now());
  last = Date.now() + wait;
  await new Promise((r) => setTimeout(r, wait));
  const res = await fetch(`${BASE}${path}&format=jsonv2&accept-language=vi`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

type Address = { road?: string; pedestrian?: string; footway?: string; path?: string; suburb?: string; quarter?: string; city_district?: string; city?: string; town?: string; county?: string; state?: string };
type Place = { name?: string; address?: Address; display_name?: string };

const rawRoad = (p: Place) => p.address?.road ?? p.address?.pedestrian ?? p.address?.path ?? p.address?.footway ?? "";
/** Bỏ chữ "Đường" ở đầu vì bản đồ ghi lúc có lúc không, trừ "Đường số 5". */
export const roadOf = (p: Place) => rawRoad(p).replace(/^Đường (?!số\s)/i, "");
/** "Công viên APEC, Đường 2 Tháng 9, Đà Nẵng" */
export const placeOf = (p: Place) => {
  const a = p.address ?? {};
  return [...new Set([p.name, rawRoad(p), a.quarter ?? a.suburb ?? a.city_district, a.city ?? a.town ?? a.county ?? a.state].filter(Boolean))].join(", ");
};

/** Bỏ tên trùng liền nhau và tên trống. */
export function mergeRoads(rows: Via[]): Via[] {
  return rows.filter((r) => r.name).filter((r, i, all) => i === 0 || all[i - 1].name !== r.name);
}

/** Tên các đường dọc theo tuyến GPX, cách nhau khoảng 0,5 km, tối đa 14 đoạn. */
export async function streetsAlong(track: Track, km: number, onStep: (done: number, total: number) => void) {
  const n = Math.min(14, Math.max(4, Math.round(km * 2)));
  const rows: Via[] = [];
  let start = "", finish = "";
  for (let i = 0; i <= n; i++) {
    onStep(i, n + 1);
    const at = (km * i) / n;
    const p = pointAt(track, at, km)!;
    const r = await ask<Place>(`/reverse?lat=${p.lat.toFixed(6)}&lon=${p.lon.toFixed(6)}&zoom=${i === 0 || i === n ? 18 : 17}`);
    if (i === 0) start = placeOf(r);
    if (i === n) finish = placeOf(r);
    rows.push({ name: roadOf(r), km: Math.round(at * 10) / 10 });
  }
  return { start, finish, via: mergeRoads(rows) };
}

/** Tọa độ của một địa điểm ở Việt Nam theo tên. null nếu không tìm thấy. */
export async function findPlace(q: string) {
  const [hit] = await ask<{ lat: string; lon: string; display_name: string }[]>(`/search?q=${encodeURIComponent(q)}&countrycodes=vn&limit=1`);
  return hit ? { lat: Number(hit.lat), lon: Number(hit.lon), label: hit.display_name } : null;
}
