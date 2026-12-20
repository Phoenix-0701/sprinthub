"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { Distance, RaceBase } from "./races";

/** Trạng thái giải ở phía Ban tổ chức (API-14, API-15). */
export type OrgStatus =
  | "DRAFT" | "PENDING" | "APPROVED" | "OPEN_REGISTRATION" | "CLOSED_REGISTRATION" | "RUNNING" | "FINISHED" | "CANCELLED";

export type OrgRace = Omit<RaceBase, "status"> & {
  status: OrgStatus;
  cuLy: { maCuLy: string; tenCuLy: string; lePhi: string; huyLuc: string | null }[];
};

export type OrgRaceDetail = Omit<RaceBase, "status"> & {
  status: OrgStatus;
  cuLy: Distance[];
  maQRThanhToan: string | null;
  coTaiKhoanNhanTien: boolean;
  taiKhoanNhanTien: { tenNganHang: string; soTaiKhoan: string } | null;
  maGiaiGoc: string | null;
  hoSo: { dossierCode: string; status: "PENDING" | "APPROVED" | "REJECTED"; isCommitted100: boolean; confirmedAt: string | null } | null;
  canhBaoCauHinh: { code: string; message: string; maCuLy: string | null }[];
};

export type Page<T> = { items: T[]; page: number; limit: number; total: number };

export const STATUS_LOOK: Record<OrgStatus, { label: string; bg: string; fg: string }> = {
  DRAFT: { label: "BẢN NHÁP", bg: "#EEF2F7", fg: "#3A4663" },
  PENDING: { label: "CHỜ DUYỆT", bg: "#FCEFC9", fg: "#7A4E00" },
  APPROVED: { label: "ĐÃ DUYỆT", bg: "#D6F5F0", fg: "#00695E" },
  OPEN_REGISTRATION: { label: "MỞ ĐĂNG KÝ", bg: "#D6F5F0", fg: "#00695E" },
  CLOSED_REGISTRATION: { label: "ĐÓNG ĐĂNG KÝ", bg: "#E2EAFB", fg: "#123F8C" },
  RUNNING: { label: "ĐANG DIỄN RA", bg: "#FF5A1F", fg: "#0F1A36" },
  FINISHED: { label: "ĐÃ KẾT THÚC", bg: "#0F1A36", fg: "#fff" },
  CANCELLED: { label: "ĐÃ HỦY", bg: "#FFE9E1", fg: "#A8340A" },
};

/** Giải được sửa cấu hình (cự ly, trạm, nhóm tuổi) khi chưa diễn ra. */
export const canEditCore = (s: OrgStatus) => ["DRAFT", "PENDING", "APPROVED", "OPEN_REGISTRATION", "CLOSED_REGISTRATION"].includes(s);

/** API-14: tất cả giải của Ban tổ chức (tối đa 100). */
export function useMyRaces(enabled = true) {
  return useQuery({
    queryKey: ["org-races"],
    enabled,
    queryFn: ({ signal }) => api<Page<OrgRace>>("/organizer/races", { query: { limit: 100 }, signal }),
  });
}

/** API-15: cấu hình đầy đủ của một giải. */
export function useOrgRace(maGiai: string | undefined) {
  return useQuery({
    queryKey: ["org-race", maGiai],
    enabled: !!maGiai,
    queryFn: ({ signal }) => api<OrgRaceDetail>(`/organizer/races/${maGiai}`, { signal }),
  });
}

/** Làm mới mọi dữ liệu của một giải sau khi lưu. */
export function useRefreshRace() {
  const qc = useQueryClient();
  return (maGiai?: string) => {
    qc.invalidateQueries({ queryKey: ["org-races"] });
    if (maGiai) {
      qc.invalidateQueries({ queryKey: ["org-race", maGiai] });
      qc.invalidateQueries({ queryKey: ["public-race", maGiai] });
    }
  };
}

export type RaceForm = {
  tenGiai: string;
  moTa: string;
  dieuLeUrl: string;
  phienBanDieuLe: string;
  diaDiem: string;
  thoiGianToChuc: string;
  hanMoDangKy: string;
  hanDongDangKy: string;
  donViToChuc: string;
  quyMoDuKien: number;
  thongTinLienHe: string;
  hanKhieuNai?: number;
  choPhepTheoDoiTrucTiep?: boolean;
};

export type DistanceForm = {
  tenCuLy: string;
  chieuDaiKm: number;
  lePhi: number;
  sucChua: number;
  tuoiToiThieu: number;
  tienToBib?: string;
  bibTu?: number;
  bibDen?: number;
};

export type AgeForm = { maNhomTuoi?: string; tenNhom: string; gioiTinhPhanHang: "MALE" | "FEMALE"; tuoiMin: number; tuoiMax: number };
export type StationForm = { maTram?: string; tenTram: string; thuTuTram: number; loaiTram: "START" | "CP" | "FINISH"; khoangCachCongDonKm: number; gioiHanCotPhut: number };

/** Máy chủ từ chối tạo giải nếu BTC chưa đồng ý điều khoản (components/OrganizerTerms.tsx). */
export const createRace = (f: RaceForm, dongYDieuKhoan: true) => api<OrgRace>("/organizer/races", { method: "POST", body: { ...f, dongYDieuKhoan } });
export const saveRace = (id: string, f: RaceForm) => api<OrgRace>(`/organizer/races/${id}`, { method: "PUT", body: f });
export const setTracking = (id: string, on: boolean) => api(`/organizer/races/${id}`, { method: "PUT", body: { choPhepTheoDoiTrucTiep: on } });
export const cloneRace = (id: string, b: { dongYDieuKhoan: true; tenGiaiMoi: string; thoiGianToChucMoi: string; hanMoDangKyMoi: string; hanDongDangKyMoi: string }) =>
  api<OrgRace>(`/organizer/races/${id}/clone`, { method: "POST", body: b });
export const cancelRace = (id: string, lyDoHuy: string) =>
  api<{ soNguoiNhan: number }>(`/organizer/races/${id}/cancel`, { method: "PATCH", body: { lyDoHuy } });
export const addDistance = (race: string, f: DistanceForm) =>
  api<{ maCuLy: string }>(`/organizer/races/${race}/distances`, { method: "POST", body: f });
export const editDistance = (id: string, f: DistanceForm) => api(`/organizer/distances/${id}`, { method: "PUT", body: f });
export const deleteDistance = (id: string) => api(`/organizer/distances/${id}`, { method: "DELETE" });
export const saveAgeGroups = (dist: string, ageGroups: AgeForm[]) =>
  api(`/organizer/distances/${dist}/age-groups`, { method: "PUT", body: { ageGroups } });
export const deleteAgeGroup = (id: string) => api(`/organizer/age-groups/${id}`, { method: "DELETE" });
export function saveRoute(dist: string, gpx: File, checkpoints: (StationForm & { viDo: number; kinhDo: number })[]) {
  const fd = new FormData();
  fd.append("checkpoints", JSON.stringify(checkpoints));
  fd.append("tepGPX", gpx);
  return api(`/organizer/distances/${dist}/route-checkpoints`, { method: "PUT", body: fd });
}
export const editStation = (id: string, f: StationForm & { viDo: number; kinhDo: number }) => api(`/organizer/checkpoints/${id}`, { method: "PUT", body: f });
export const deleteStation = (id: string) => api(`/organizer/checkpoints/${id}`, { method: "DELETE" });
export const addWave = (dist: string, tenWave: string, gioDuKien: string) =>
  api(`/organizer/distances/${dist}/waves`, { method: "POST", body: { tenWave, gioDuKien } });
export const moveWave = (id: string, b: { gioDuKien: string; tenWave?: string; lyDo?: string }) =>
  api(`/organizer/waves/${id}`, { method: "PUT", body: b });
export const deleteWave = (id: string) => api(`/organizer/waves/${id}`, { method: "DELETE" });
export function savePaymentAccount(race: string, tenNganHang: string, soTaiKhoan: string) {
  return api(`/organizer/races/${race}/payment-account`, {
    method: "PUT", body: { tenNganHang, soTaiKhoan, daXacNhan: true },
  });
}

export function uploadPaymentQr(race: string, file: File) {
  const fd = new FormData();
  fd.append("anhQR", file);
  return api(`/organizer/races/${race}/payment-qr`, { method: "PUT", body: fd });
}
export const removePaymentQr = (race: string) => api(`/organizer/races/${race}/payment-qr`, { method: "DELETE" });
export function submitProof(race: string, file: File) {
  const fd = new FormData();
  fd.append("fileDauMoc", file);
  fd.append("camKet100", "true");
  return api<{ status: string }>(`/organizer/races/${race}/dossier/submit-proof`, { method: "POST", body: fd });
}

/** Nhóm tuổi mặc định (nam và nữ) bắt đầu từ tuổi tối thiểu, liền mạch tới 99 như back-end yêu cầu. */
export function defaultAgeGroups(minAge: number): AgeForm[] {
  const cuts = [minAge, 30, 40, 50, 60].filter((a, i, arr) => i === 0 || (a > minAge && a > arr[i - 1]));
  const out: AgeForm[] = [];
  for (const g of ["MALE", "FEMALE"] as const) {
    cuts.forEach((from, i) => {
      const to = i + 1 < cuts.length ? cuts[i + 1] - 1 : 99;
      out.push({ tenNhom: `${g === "MALE" ? "Nam" : "Nữ"} ${from}–${to}`, gioiTinhPhanHang: g, tuoiMin: from, tuoiMax: to });
    });
  }
  return out;
}

/* ---------- Ngày giờ: ô nhập dùng giờ Việt Nam, API dùng ISO UTC ---------- */

/** ISO -> "2027-01-17" (theo giờ VN) cho <input type=date>. */
export function isoToDay(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 7 * 3600e3);
  return d.toISOString().slice(0, 10);
}
/** ISO -> "05:30" (giờ VN). */
export function isoToClock(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 7 * 3600e3);
  return d.toISOString().slice(11, 16);
}
/** "2027-01-17" + "05:30" (giờ VN) -> ISO UTC. */
export function vnToIso(day: string, clock = "00:00") {
  if (!day) return "";
  return new Date(`${day}T${clock || "00:00"}:00+07:00`).toISOString();
}
