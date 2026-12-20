"use client";

import { useQueries, useQuery, type UseQueryOptions } from "@tanstack/react-query";
import { api } from "./api";
import { tr } from "./i18n";
import { session, type Profile } from "./session";
import type { AgeGroup, Page } from "./races";

export type PayStatus =
  | "UNPAID" | "PAYMENT_PENDING" | "PAID" | "REFUNDED" | "CANCELED" | "PAYMENT_REJECTED"
  | "PAID_WAITLIST_OR_REFUND" | "PARTIALLY_REFUNDED";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELED";
export type HoldStatus = "LEGACY_UNVERIFIED" | "HELD" | "CONFIRMED" | "EXPIRED" | "RELEASED" | "WAITLIST";

/** Đơn đăng ký (API-38, API-40). */
export type Registration = {
  maDangKy: string;
  maGiai: string;
  coAo: string | null;
  soTienPhaiThu: number | string | null;
  donViTienTe: string;
  ttThanhToan: PayStatus;
  ttDuyet: ApprovalStatus;
  ttNhanRaceKit: "NOT_COLLECTED" | "RACE_KIT_COLLECTED";
  soBib: string | null;
  giuCho: HoldStatus;
  paymentExpiresAt: string | null;
  gioiTinhPhanHang: "MALE" | "FEMALE" | "OTHER" | null;
  tuoiNgayDua: number | null;
  maNhomTuoi: string | null;
  tenNhomTuoi: string | null;
  phienBanDieuLe: string | null;
};

export type ResultEntry = {
  leaderboardVersion: { versionNumber: number; status: "PROVISIONAL" | "VERIFIED" | "FINAL" | "PUBLISHED" };
  athleteResult: {
    id: string;
    chipTimeSeconds: number | null;
    gunTimeSeconds: number | null;
    competitionStatus: string;
    genderRank: number | null;
    ageGroupRank: number | null;
    eCertificate: { id: string; validityStatus: "VALID" | "REVOKED"; pdfFileUrl: string } | null;
  };
};

/** Chi tiết đơn (API-41). */
export type RegistrationDetail = Registration & {
  maCuLy: string;
  maQR: string | null;
  wave: { id: string; name: string; scheduledStartTime: string | null } | null;
  giaoDich: {
    id: string;
    status: string;
    currency: string;
    transactionTime: string;
    amount: string;
    onlinePayment: { gatewayName: string | null } | null;
  }[];
  ketQua: ResultEntry[];
};

/** API-40: tối đa 100 đơn gần nhất. */
export function useMyRegistrations(enabled = true) {
  return useQuery({
    queryKey: ["my-registrations"],
    enabled,
    queryFn: ({ signal }) => api<Page<Registration>>("/runner/registrations", { query: { limit: 100 }, signal }),
  });
}

/** API-41 */
export function useRegistration(
  id: string | null | undefined,
  refetchMs?: UseQueryOptions<RegistrationDetail, Error, RegistrationDetail, (string | null | undefined)[]>["refetchInterval"],
) {
  return useQuery({
    queryKey: ["registration", id],
    enabled: !!id,
    refetchInterval: refetchMs ?? false,
    queryFn: ({ signal }) => api<RegistrationDetail>(`/runner/registrations/${id}`, { signal }),
  });
}

/** API-41 cho nhiều đơn cùng lúc. */
export function useRegistrationDetails(ids: string[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ["registration", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<RegistrationDetail>(`/runner/registrations/${id}`, { signal }),
    })),
  });
}

/** API-09 */
export function useProfile(enabled = true) {
  return useQuery({
    queryKey: ["profile"],
    enabled,
    queryFn: ({ signal }) => api<Profile>("/users/me/profile", { signal }),
  });
}

export type ProfilePatch = Partial<
  Pick<Profile, "hoTen" | "gioiTinh" | "ngaySinh" | "sdt" | "quocTich" | "cauLacBo" | "tenLHKC" | "sdtLHKC" | "quanHeLHKC">
>;

/** API-10. Cập nhật luôn hồ sơ trong phiên để header hiện đúng tên. */
export async function updateProfile(patch: ProfilePatch) {
  const p = await api<Profile>("/users/me/profile", { method: "PUT", body: patch });
  session.update({ user: p });
  return p;
}

export type RegisterBody = {
  maCuLy: string;
  dongYDieuLe: true;
  phienBanDieuLe: string;
  coAo: string;
  nhomThiDau?: "MALE" | "FEMALE";
  tenGiamHo?: string;
  sdtGiamHo?: string;
  quanHeGiamHo?: string;
};

/** API-38. `key` là UUID v4, dùng lại khi thử lại cùng yêu cầu. */
export function createRegistration(body: RegisterBody, key: string) {
  return api<Registration>("/registrations", { method: "POST", body, headers: { "Idempotency-Key": key } });
}

/** Back-end chỉ chấp nhận đúng URL trả về đã cấu hình (VNP_RETURN_URL). */
export const returnUrl = () => `${window.location.origin}/payments/return`;

const PENDING_KEY = "sprinthub.pendingPayment";
export type PendingPayment = { maDangKy: string; maGiai: string; maGiaoDich: string };
export const pendingPayment = {
  get(): PendingPayment | null {
    try {
      return JSON.parse(window.sessionStorage.getItem(PENDING_KEY) ?? "null");
    } catch {
      return null;
    }
  },
  set(p: PendingPayment) {
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(p));
  },
};

/** API-42 */
export function payOnline(maDangKy: string, key: string) {
  return api<{ maGiaoDich: string; maDangKy: string; soTien: number; tienTe: string; paymentUrl: string }>(
    "/payments/online/create",
    { method: "POST", body: { maDangKy, returnUrl: returnUrl() }, headers: { "Idempotency-Key": key } },
  );
}

/** API-44 */
export function payManual(maDangKy: string, file: File, note: string, key: string) {
  const fd = new FormData();
  fd.set("maDangKy", maDangKy);
  if (note.trim()) fd.set("ghiChuChuyenKhoan", note.trim());
  fd.set("fileAnhBienLai", file);
  return api<{ maGiaoDich: string; ttThanhToan: "PAYMENT_PENDING" }>("/payments/manual-transfer", {
    method: "POST",
    body: fd,
    headers: { "Idempotency-Key": key },
  });
}

export const newKey = () => crypto.randomUUID();

/** Tuổi tròn vào ngày chạy, giống cách back-end tính. */
export function ageOn(dob: string | null | undefined, raceIso: string | null | undefined) {
  if (!dob || !raceIso) return null;
  const [y, m, d] = dob.split("-").map(Number);
  const r = new Date(raceIso);
  const ry = r.getUTCFullYear(), rm = r.getUTCMonth() + 1, rd = r.getUTCDate();
  return ry - y - (rm < m || (rm === m && rd < d) ? 1 : 0);
}

export function groupFor(groups: AgeGroup[], gender: string | null | undefined, age: number | null) {
  if (age === null || !gender) return null;
  return groups.find((g) => (g.genderCategory === gender || g.genderCategory === null) && age >= g.minAge && age <= g.maxAge) ?? null;
}

/** Đơn còn thanh toán tiếp được không (giống điều kiện của back-end, trừ khung giờ mở bán). */
export function canPay(o: Registration, now = Date.now()) {
  return (
    ["UNPAID", "PAYMENT_PENDING", "PAYMENT_REJECTED"].includes(o.ttThanhToan) &&
    o.ttDuyet === "PENDING" &&
    o.giuCho === "HELD" &&
    !!o.paymentExpiresAt &&
    new Date(o.paymentExpiresAt).getTime() > now &&
    Number(o.soTienPhaiThu ?? 0) > 0
  );
}

/** Nhãn trạng thái đơn: [nhãn tiếng Việt, nền, chữ, giải thích]. */
export function orderState(o: Registration): [string, string, string, string] {
  const warn = ["#FCEFC9", "#7A4E00"], ok = ["#D6F5F0", "#00695E"], bad = ["#FFE9E1", "#A8340A"], info = ["#E2EAFB", "#123F8C"], off = ["#EEF2F7", "#56617A"];
  if (o.ttDuyet === "REJECTED") return [tr("BỊ TỪ CHỐI"), bad[0], bad[1], tr("Ban tổ chức đã từ chối đơn. Xem email để biết lý do.")];
  if (o.ttDuyet === "CANCELED" || o.ttThanhToan === "CANCELED") return [tr("ĐÃ HỦY"), off[0], off[1], tr("Đơn đã hủy.")];
  if (o.ttThanhToan === "REFUNDED" || o.ttThanhToan === "PARTIALLY_REFUNDED") return [tr(o.ttThanhToan === "REFUNDED" ? "ĐÃ HOÀN TIỀN" : "HOÀN MỘT PHẦN"), off[0], off[1], tr("Lệ phí đã được hoàn.")];
  if (o.ttThanhToan === "PAID_WAITLIST_OR_REFUND") return [tr("DANH SÁCH CHỜ"), warn[0], warn[1], tr("Cự ly đã đủ chỗ khi tiền về. Ban tổ chức sẽ xếp chờ hoặc hoàn tiền.")];
  if (o.ttDuyet === "APPROVED") {
    if (o.ttNhanRaceKit === "RACE_KIT_COLLECTED") return [tr("ĐÃ NHẬN KIT"), ok[0], ok[1], tr("Đã nhận race-kit. Hẹn gặp bạn ở vạch xuất phát.")];
    return [tr("ĐÃ DUYỆT"), ok[0], ok[1], o.soBib ? tr("Đã duyệt, BIB {bib}. Mang QR đến quầy để nhận race-kit.", { bib: o.soBib }) : tr("Đã duyệt, BIB sẽ hiện khi ban tổ chức cấp số.")];
  }
  if (o.ttThanhToan === "PAID") return [tr("ĐÃ THANH TOÁN"), info[0], info[1], tr("Đã thanh toán, đang chờ ban tổ chức duyệt đơn.")];
  if (o.ttThanhToan === "PAYMENT_REJECTED") return [tr("BIÊN LAI BỊ TỪ CHỐI"), bad[0], bad[1], tr("Biên lai chưa hợp lệ. Hãy thanh toán lại trong thời gian giữ chỗ.")];
  if (o.ttThanhToan === "PAYMENT_PENDING") {
    if (o.giuCho === "CONFIRMED") return [tr("CHỜ ĐỐI SOÁT"), warn[0], warn[1], tr("Ban tổ chức đang đối soát biên lai. BIB sẽ được cấp sau khi đơn được duyệt.")];
    return [tr("CHỜ XÁC NHẬN"), warn[0], warn[1], tr("Đang chờ cổng thanh toán xác nhận.")];
  }
  if (o.giuCho === "EXPIRED" || o.giuCho === "RELEASED" || !canPay(o)) return [tr("HẾT GIỮ CHỖ"), off[0], off[1], tr("Hết thời gian giữ chỗ. Bạn có thể đăng ký lại nếu giải còn mở.")];
  return [tr("CHƯA THANH TOÁN"), warn[0], warn[1], tr("Chưa thanh toán. Suất được giữ đến hết thời gian bên dưới.")];
}

export const SHIRT_SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

export const GENDER_LABEL: Record<string, string> = { MALE: "Nam", FEMALE: "Nữ", OTHER: "Khác" };
