"use client";

import { tr } from "./i18n";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { daysUntil, fmtDate, fmtMoney } from "./format";

export type PublicStatus = "APPROVED" | "OPEN_REGISTRATION" | "CLOSED_REGISTRATION" | "RUNNING" | "FINISHED" | "CANCELLED";

export type RaceBase = {
  maGiai: string;
  choPhepTheoDoiTrucTiep: boolean;
  tenGiai: string;
  moTa: string | null;
  dieuLeUrl: string | null;
  phienBanDieuLe: string | null;
  diaDiem: string | null;
  thoiGianToChuc: string | null;
  hanMoDangKy: string | null;
  hanDongDangKy: string | null;
  donViToChuc: string | null;
  quyMoDuKien: number | null;
  thongTinLienHe: string | null;
  hanKhieuNai: number;
  status: PublicStatus;
};

export type RaceListItem = RaceBase & {
  cuLy: { maCuLy: string; tenCuLy: string; lePhi: string; huyLuc: string | null }[];
};

export type Checkpoint = {
  id: string;
  distanceId: string;
  name: string | null;
  gioiHanCotPhut: number | null;
  latitude: number | null;
  longitude: number | null;
  debounceWindowSeconds: number;
  sequenceOrder: number;
  cumulativeDistanceKm: string;
  checkpointType: "START" | "CHECKPOINT" | "FINISH" | string;
  isMandatory: boolean;
};

export type Wave = {
  id: string;
  status: string;
  distanceId: string;
  name: string;
  scheduledStartTime: string | null;
  gunStartTime: string | null;
};

export type AgeGroup = {
  id: string;
  distanceId: string;
  minAge: number;
  maxAge: number;
  label: string;
  genderCategory: "MALE" | "FEMALE" | "OTHER" | null;
};

export type Distance = {
  maCuLy: string;
  tenCuLy: string;
  chieuDaiKm: string;
  lePhi: string;
  sucChua: number | null;
  /** Chỉ có khi BTC hoặc nhân sự xem (API-15). */
  soDaDuyet?: number;
  soChoDuyet?: number;
  tuoiToiThieu: number | null;
  tepGPX: string | null;
  tienToBib: string | null;
  bibTu: number;
  bibDen: number;
  nhomTuoi: AgeGroup[];
  huyLuc: string | null;
  hanDoiCoAo: string | null;
  tram: Checkpoint[];
  wave: Wave[];
};

/** maQRThanhToan: ảnh QR nhận tiền của BTC (data URL), null nếu BTC chưa tải. */
export type RaceDetail = RaceBase & { cuLy: Distance[]; maQRThanhToan: string | null; coTaiKhoanNhanTien: boolean };

export type Page<T> = { items: T[]; page: number; limit: number; total: number };

/** API-12 */
export function usePublicRaces(params: { status?: string; keyword?: string; limit?: number } = {}) {
  return useQuery({
    queryKey: ["public-races", params],
    queryFn: ({ signal }) =>
      api<Page<RaceListItem>>("/public/races", {
        query: { limit: params.limit ?? 100, status: params.status, keyword: params.keyword },
        auth: false,
        signal,
      }),
  });
}

/** API-13 */
export function usePublicRace(maGiai: string | undefined, refresh = false) {
  return useQuery({
    queryKey: ["public-race", maGiai],
    enabled: !!maGiai,
    refetchOnMount: refresh ? "always" : true,
    queryFn: ({ signal }) => api<RaceDetail>(`/public/races/${maGiai}`, { auth: false, signal }),
  });
}

export type Tab = "soon" | "live" | "done";
export const tabOf = (s: PublicStatus): Tab =>
  s === "RUNNING" ? "live" : s === "FINISHED" ? "done" : "soon";

export const activeDistances = <T extends { huyLuc: string | null }>(list: T[]) => list.filter((d) => !d.huyLuc);

/** Sắp xếp cự ly theo số km trong tên (5K, 10K, 21K...). */
export function sortDistances<T extends { tenCuLy: string; chieuDaiKm?: string }>(list: T[]) {
  const km = (d: T) => Number(d.chieuDaiKm ?? parseFloat(d.tenCuLy)) || 0;
  return [...list].sort((a, b) => km(a) - km(b));
}

export function minFee(r: RaceListItem | RaceDetail) {
  const fees = activeDistances(r.cuLy as { huyLuc: string | null; lePhi: string }[]).map((d) => Number(d.lePhi));
  if (!fees.length) return null;
  return Math.min(...fees);
}

export function feeText(r: RaceListItem | RaceDetail) {
  const f = minFee(r);
  if (f === null) return tr("Chưa có cự ly");
  if (f === 0) return tr("Miễn phí");
  return tr("Từ {fee}", { fee: fmtMoney(f) });
}

/** Tỉnh, thành: phần cuối của địa điểm sau dấu phẩy, bỏ ghi chú trong ngoặc. */
export function provinceOf(place: string | null) {
  if (!place) return "";
  const p = place.replace(/\([^)]*\)/g, "").split(",");
  return p[p.length - 1].trim();
}

export type Look = {
  status: string;
  sBg: string;
  sFg: string;
  cta: string;
  href: string;
  cBg: string;
  cFg: string;
  cLine: string;
  off: boolean;
  note: string;
  canReg: boolean;
};

/**
 * Giai đoạn đăng ký thực tế. Back-end nhận đơn khi giải ở APPROVED hoặc
 * OPEN_REGISTRATION và hiện tại nằm trong [hanMoDangKy, hanDongDangKy).
 */
export function regPhase(r: RaceBase, now = Date.now()): "before" | "open" | "closed" | "none" {
  if (r.status !== "APPROVED" && r.status !== "OPEN_REGISTRATION" && r.status !== "CLOSED_REGISTRATION") return "none";
  if (r.status === "CLOSED_REGISTRATION") return "closed";
  const a = r.hanMoDangKy ? new Date(r.hanMoDangKy).getTime() : null;
  const b = r.hanDongDangKy ? new Date(r.hanDongDangKy).getTime() : null;
  if (a === null || b === null) return r.status === "OPEN_REGISTRATION" ? "open" : "before";
  if (now < a) return "before";
  if (now >= b) return "closed";
  return "open";
}

/** Cách hiển thị một giải theo trạng thái, như bản thiết kế (RaceCard). */
export function lookOf(r: RaceBase): Look {
  const d = r.thoiGianToChuc ? daysUntil(r.thoiGianToChuc) : null;
  const phase = regPhase(r);
  const left = d === null ? "" : d > 0 ? tr("còn {d} ngày", { d }) : d === 0 ? tr("hôm nay") : "";
  const base = { cBg: "#fff", cFg: "#0F1A36", cLine: "#0F1A36", off: false, canReg: false, href: "" };
  const key = phase === "open" ? "OPEN_REGISTRATION" : phase === "before" ? "APPROVED" : phase === "closed" ? "CLOSED_REGISTRATION" : r.status;
  switch (key) {
    case "OPEN_REGISTRATION":
      return { ...base, status: tr("Mở đăng ký"), sBg: "#D6F5F0", sFg: "#00695E", cta: tr("Đăng ký"), href: `/giai/${r.maGiai}/dang-ky`, cBg: "#FF5A1F", cFg: "#0F1A36", cLine: "#FF5A1F", note: left, canReg: true };
    case "APPROVED":
      return { ...base, status: tr("Sắp mở đăng ký"), sBg: "#E2EAFB", sFg: "#123F8C", cta: tr("Chưa mở"), off: true, note: r.hanMoDangKy ? tr("mở ngày {date}", { date: fmtDate(r.hanMoDangKy).slice(0, 5) }) : left };
    case "CLOSED_REGISTRATION":
      return { ...base, status: tr("Đã đóng đăng ký"), sBg: "#EEF2F7", sFg: "#3A4663", cta: tr("Đã đóng"), off: true, note: left };
    case "RUNNING":
      return { ...base, status: tr("Đang diễn ra"), sBg: "#0F1A36", sFg: "#fff", cta: tr("Theo dõi"), href: `/tra-cuu?giai=${r.maGiai}`, cBg: "#0F1A36", cFg: "#fff", cLine: "#0F1A36", note: tr("đang chạy") };
    case "FINISHED":
      return { ...base, status: tr("Đã kết thúc"), sBg: "#EEF2F7", sFg: "#3A4663", cta: tr("Kết quả"), href: `/ket-qua?giai=${r.maGiai}`, note: tr("đã kết thúc") };
    default:
      return { ...base, status: tr("Đã hủy"), sBg: "#FFE9E1", sFg: "#A8340A", cta: tr("Đã hủy"), off: true, note: tr("đã hủy") };
  }
}
