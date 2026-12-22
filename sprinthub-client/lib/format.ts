import { currentLang, tr } from "./i18n";

const TZ = "Asia/Ho_Chi_Minh";
const locale = () => (currentLang() === "en" ? "en-US" : "vi-VN");

/** 1.200 (vi) / 1,200 (en) */
export const fmtNumber = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString(locale());

/** 100.000 đ (vi) / 100,000 VND (en) */
export function fmtMoney(v: string | number | null | undefined) {
  const n = Number(v ?? 0);
  return n === 0 ? tr("Miễn phí") : `${fmtNumber(n)} ${currentLang() === "en" ? "VND" : "đ"}`;
}

function parts(iso: string) {
  const d = new Date(iso);
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "long",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => f.find((p) => p.type === t)?.value ?? "";
  return { day: get("day"), month: get("month"), year: get("year"), hour: get("hour"), minute: get("minute"), second: get("second"), weekday: get("weekday") };
}

/** 17.01.2027 */
export function fmtDate(iso?: string | null) {
  if (!iso) return "";
  const p = parts(iso);
  return `${p.day}.${p.month}.${p.year}`;
}
/** 17.01 */
export function fmtDayMonth(iso?: string | null) {
  if (!iso) return "";
  const p = parts(iso);
  return `${p.day}.${p.month}`;
}
/** 05:30 */
export function fmtTime(iso?: string | null) {
  if (!iso) return "";
  const p = parts(iso);
  return `${p.hour}:${p.minute}`;
}
export function fmtTimeSec(iso?: string | null) {
  if (!iso) return "";
  const p = parts(iso);
  return `${p.hour}:${p.minute}:${p.second}`;
}
const WEEKDAY: Record<string, string> = {
  Monday: "Thứ hai",
  Tuesday: "Thứ ba",
  Wednesday: "Thứ tư",
  Thursday: "Thứ năm",
  Friday: "Thứ sáu",
  Saturday: "Thứ bảy",
  Sunday: "Chủ nhật",
};
/** Chủ nhật, 17.01.2027 */
export function fmtLongDate(iso?: string | null) {
  if (!iso) return "";
  const w = WEEKDAY[parts(iso).weekday];
  return `${w ? tr(w) : ""}, ${fmtDate(iso)}`;
}
export function dateParts(iso: string) {
  const p = parts(iso);
  return { day: p.day, month: Number(p.month), year: Number(p.year) };
}

/** 3725 -> 01:02:05 */
export function fmtDuration(sec: number | null | undefined) {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "–";
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return [h, m, r].map((x) => String(x).padStart(2, "0")).join(":");
}

/** 225 phút -> "3 giờ 45" */
export function fmtMinutes(min: number | string | null | undefined) {
  if (min === null || min === undefined || min === "") return "–";
  const m = Math.round(Number(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return tr("{r} phút", { r });
  return r ? tr("{h} giờ {m}", { h, m: String(r).padStart(2, "0") }) : tr("{h} giờ", { h });
}

/** Số ngày từ hôm nay (theo giờ VN) tới ngày đó. */
export function daysUntil(iso: string, now = Date.now()) {
  const a = parts(new Date(now).toISOString());
  const b = parts(iso);
  const da = Date.UTC(+a.year, +a.month - 1, +a.day);
  const db = Date.UTC(+b.year, +b.month - 1, +b.day);
  return Math.round((db - da) / 864e5);
}

export function fmtKm(km: number | string) {
  const n = Number(km);
  return `${Number.isInteger(n) ? n : n.toLocaleString(locale(), { maximumFractionDigits: 2 })} km`;
}

/** Pace phút/km từ số giây và km. */
export function pace(sec: number, km: number) {
  if (!sec || !km) return "–";
  const p = sec / km;
  const m = Math.floor(p / 60);
  const s = Math.floor(p % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Nội dung chuyển khoản để BTC đối soát: 8 ký tự đầu mã đơn, cự ly, tên không dấu (tối đa 12 chữ cuối). */
export function transferCode(maDangKy: string, tenCuLy: string | undefined, name: string) {
  const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^A-Za-z]/g, "").toUpperCase().slice(-12);
  return [maDangKy.replace(/-/g, "").slice(0, 8).toUpperCase(), tenCuLy, ascii].filter(Boolean).join("-");
}
