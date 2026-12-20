import type { RaceDetail } from "./races";
import type { RegistrationDetail } from "./registrations";

// Chỉ URL không có tham số don mới được phép bắt đầu một đơn mới.
export function resumeLink(params: Pick<URLSearchParams, "getAll">) {
  const orders = params.getAll("don");
  const distances = params.getAll("culy");
  if (!orders.length) return { kind: "new" } as const;
  if (orders.length !== 1 || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orders[0]) ||
      distances.length > 1 || distances[0] === "") return { kind: "invalid" } as const;
  return { kind: "resume", id: orders[0], distance: distances[0] } as const;
}

export function matchesRegistration(
  link: Extract<ReturnType<typeof resumeLink>, { kind: "resume" }>,
  race: Pick<RaceDetail, "maGiai" | "cuLy">,
  order?: Pick<RegistrationDetail, "maDangKy" | "maGiai" | "maCuLy">,
) {
  return !!order && order.maDangKy === link.id && order.maGiai === race.maGiai &&
    (!link.distance || link.distance === order.maCuLy) &&
    race.cuLy.some((d) => d.maCuLy === order.maCuLy && !d.huyLuc);
}

/** Ngày sinh là ngày lịch. Mốc thi đấu là thời điểm, quy về ngày Việt Nam như years() của BE. */
export function ageOn(dob: string | null | undefined, raceIso: string | null | undefined) {
  if (!dob || !raceIso) return null;
  const [y, m, d] = dob.slice(0, 10).split("-").map(Number);
  const event = new Date(Date.parse(raceIso) + 7 * 3_600_000);
  if (!y || !m || !d || Number.isNaN(event.getTime())) return null;
  const month = event.getUTCMonth() + 1;
  return event.getUTCFullYear() - y - Number(month < m || (month === m && event.getUTCDate() < d));
}

export function receiptError(file: Pick<File, "type" | "name" | "size">) {
  if (file.size > 5 * 1024 * 1024) return "size";
  const type = /\.jpe?g$/i.test(file.name) ? "image/jpeg" :
    /\.png$/i.test(file.name) ? "image/png" : /\.webp$/i.test(file.name) ? "image/webp" : null;
  return file.size > 0 && type && (!file.type || file.type === type) ? null : "format";
}
