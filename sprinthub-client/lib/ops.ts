"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, errorText } from "./api";
import { tr } from "./i18n";
import type { OrgRaceDetail } from "./organizer";
import type { RaceDetail } from "./races";
import { useSession } from "./session";

/** Quyền chuyên môn (API-34) và nhãn tiếng Việt. */
export type Perm = "VIEW_PROVISIONAL" | "VERIFY_ANOMALY" | "CONFIRM_DNS_DNF_DSQ" | "HANDLE_DISPUTE" | "VIEW_STATS";
export const PERM_LABEL: Record<Perm, string> = {
  VIEW_PROVISIONAL: "Xem kết quả tạm thời",
  VERIFY_ANOMALY: "Xác minh bất thường",
  CONFIRM_DNS_DNF_DSQ: "Xác nhận DNS, DNF, DSQ",
  HANDLE_DISPUTE: "Xử lý khiếu nại",
  VIEW_STATS: "Xem thống kê",
};

export type Access = { role: "org" | "ptcm" | null; perms: Perm[]; can: (p: Perm) => boolean };

/** Vai trò của người đang đăng nhập ở một giải: Organizer (chủ giải) hoặc PTCM được phân công. */
export function useAccess(maGiai?: string): Access | undefined {
  const s = useSession();
  if (s === undefined) return undefined;
  if (!s) return { role: null, perms: [], can: () => false };
  if (s.user.roles.includes("ORGANIZER")) return { role: "org", perms: Object.keys(PERM_LABEL) as Perm[], can: () => true };
  const a = s.assignedRaces?.find((x) => x.chucDanh === "PTCM" && (!maGiai || x.maGiai === maGiai));
  if (a) {
    const perms = a.quyenChuyenMon as Perm[];
    return { role: "ptcm", perms, can: (p) => perms.includes(p) };
  }
  return { role: null, perms: [], can: () => false };
}

/** Dữ liệu giải cho các màn chung Organizer/PTCM: Organizer đọc API-15, PTCM đọc trang công khai API-13. */
export function useOpsRace(maGiai: string | undefined, role: Access["role"] | undefined) {
  return useQuery<RaceDetail | OrgRaceDetail>({
    queryKey: role === "org" ? ["org-race", maGiai] : ["public-race", maGiai],
    enabled: !!maGiai && !!role,
    queryFn: ({ signal }) =>
      role === "org"
        ? api<OrgRaceDetail>(`/organizer/races/${maGiai}`, { signal })
        : api<RaceDetail>(`/public/races/${maGiai}`, { auth: false, signal }),
  });
}

/* ---------- API-56 Dashboard điều hành ---------- */

export type WaveState = "WAITING" | "RUNNING" | "CLOSED" | "CANCELED";
export type Reader = {
  maDauDoc: string; syncStatus: string; isReady: boolean; isReadyEffective: boolean; heartbeatExpiresAt: string;
  pendingBufferCount: number; allDataSynced: boolean; clockOffsetMs: number | null; readinessReason: string | null;
  decoderSyncStatus: string | null;
};
export type Station = { maTram: string; tenTram: string | null; batBuoc: boolean; soVDVQuaTram: number; isReady: boolean; allDataSynced: boolean; dauDoc: Reader[] };
export type DashDistance = {
  maCuLy: string; tenCuLy: string; closedAt: string | null; canceledAt: string | null;
  waves: { maWave: string; tenWave: string; gioDuKien: string | null; gunStartTime: string | null; status: WaveState }[];
  tram: Station[];
};
export type Dashboard = { maGiai: string; serverTime: string; cuLy: DashDistance[] };

export function useDashboard(maGiai: string, enabled = true) {
  return useQuery({
    queryKey: ["ops-dash", maGiai],
    enabled,
    refetchInterval: 5000,
    queryFn: ({ signal }) => api<Dashboard>(`/operator/races/${maGiai}/dashboard`, { signal }),
  });
}

/** Đồng hồ máy chủ chạy từng giây (lệch so với máy này được bù). */
export function useServerClock(serverTime?: string) {
  const [now, setNow] = useState(() => Date.now());
  const off = useRef(0);
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (serverTime && serverTime !== seen.current) {
      seen.current = serverTime;
      off.current = new Date(serverTime).getTime() - Date.now();
    }
  }, [serverTime]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + off.current), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/* ---------- Kết quả ---------- */

export type BoardStatus = "PROVISIONAL" | "VERIFIED" | "FINAL" | "PUBLISHED";
export type BoardVersion = { id: string; versionNumber: number; status: BoardStatus; publishedAt: string | null };

/** API-89 kèm token: thấy cả phiên bản nội bộ. Phiên bản hiện hành là số lớn nhất. */
export function useBoards(maCuLy: string | undefined) {
  return useQuery({
    queryKey: ["boards", maCuLy],
    enabled: !!maCuLy,
    queryFn: ({ signal }) => api<{ items: BoardVersion[]; defaultVersion: number | null }>(`/public/distances/${maCuLy}/result-versions`, { signal }),
  });
}

export type Passage = { checkpointId: string; selectedRawReadId: string | null; timestamp: string; cutoffSeconds: number | null; validForProgress?: boolean };
export type Anomaly = {
  maKQ_VDV: string; maDangKy: string; soBIB: string | null; hoTen?: string | null; ttThiDau: "STARTED" | "NEEDS_VERIFICATION" | "PROPOSED_DNS" | "PROPOSED_DNF";
  timingEvidence: { chipId?: string | null; flags?: string[]; passages?: Passage[]; isManualDecisionLocked?: boolean; manualReason?: string };
};

export const FLAG_LABEL: Record<string, string> = {
  MISSING_MANDATORY_CP: "Thiếu mốc trạm bắt buộc",
  MISSING_FINISH_AT_CLOSE: "Không có mốc về đích khi đóng cự ly",
  MISSING_START: "Không có mốc xuất phát",
  MISSING_WAVE_START: "Wave chưa có giờ súng",
  NO_READS_ON_COURSE: "Không có lượt đọc nào trên tuyến",
  OUT_OF_ORDER_TIMESTAMP: "Sai thứ tự thời gian giữa các trạm",
  COT_EXCEEDED: "Quá giờ cắt (COT)",
  SHARED_GATE_CONFLICT: "Trùng cổng đọc chung",
  DECODER_CLOCK_DRIFT: "Đồng hồ đầu đọc lệch",
  AMBIGUOUS_PASSAGE: "Nhiều lượt đọc khó chọn",
  BEFORE_GUN: "Đọc trước giờ súng",
  UNRESOLVED_READS: "Còn lượt đọc chưa xử lý",
  INCOMPLETE_STATION_SYNC: "Trạm chưa đồng bộ đủ",
};
export const flagText = (f: string) => (FLAG_LABEL[f] ? tr(FLAG_LABEL[f]) : f.replaceAll("_", " ").toLowerCase());

export const COMPETITION_LABEL: Record<string, [string, string, string]> = {
  REGISTERED: ["ĐÃ ĐĂNG KÝ", "#EEF2F7", "#3A4663"], STARTED: ["ĐANG CHẠY", "#E2EAFB", "#123F8C"], FINISHED: ["VỀ ĐÍCH", "#D6F5F0", "#00695E"],
  NEEDS_VERIFICATION: ["CẦN XÁC MINH", "#FCEFC9", "#7A4E00"], PROPOSED_DNS: ["ĐỀ XUẤT DNS", "#FFE9E1", "#A8340A"], PROPOSED_DNF: ["ĐỀ XUẤT DNF", "#FFE9E1", "#A8340A"],
  DNS_PROPOSED: ["ĐỀ XUẤT DNS", "#FFE9E1", "#A8340A"], DNF_PROPOSED: ["ĐỀ XUẤT DNF", "#FFE9E1", "#A8340A"],
  DNS: ["DNS", "#EEF2F7", "#3A4663"], DNF: ["DNF", "#EEF2F7", "#3A4663"], DSQ: ["DSQ", "#0F1A36", "#fff"], WAVE_CANCELED: ["WAVE HỦY", "#EEF2F7", "#3A4663"],
};

/* ---------- Khiếu nại ---------- */

export type DisputeState = "DISPUTE_OPEN" | "IN_REVIEW" | "NEED_INFO" | "ACCEPTED" | "REJECTED" | "EXPIRED_CLOSED" | "PENDING_CORRECTION";
export const DISPUTE_LOOK: Record<string, [string, string, string]> = {
  DISPUTE_OPEN: ["ĐANG MỞ", "#FF5A1F", "#0F1A36"], OPEN: ["ĐANG MỞ", "#FF5A1F", "#0F1A36"], IN_REVIEW: ["ĐANG XEM XÉT", "#FCEFC9", "#7A4E00"],
  NEED_INFO: ["CHỜ VĐV BỔ SUNG", "#E2EAFB", "#123F8C"], ACCEPTED: ["CHẤP NHẬN", "#D6F5F0", "#00695E"], REJECTED: ["TỪ CHỐI", "#EEF2F7", "#3A4663"],
  EXPIRED_CLOSED: ["HẾT HẠN", "#EEF2F7", "#3A4663"], PENDING_CORRECTION: ["CHỜ HIỆU CHỈNH", "#FCEFC9", "#7A4E00"],
};
export const DISPUTE_TYPES = [
  "Thiếu ghi nhận tại Checkpoint hoặc Finish",
  "Sai thời gian",
  "Sai thông tin cá nhân, nhóm tuổi hoặc giới tính phân hạng",
  "Sai trạng thái DNS, DNF, DSQ",
  "Khác",
];
export type CorrectionAction = "SUPPLEMENT_STATION_TIME" | "UPDATE_STATION_TIME" | "UPDATE_COMPETITION_STATUS" | "UPDATE_GUN_START" | "UPDATE_CLASSIFICATION" | "SWAP_OR_REBIND_CHIP_BIB";
export const CORRECTION_LABEL: Record<CorrectionAction, string> = {
  SUPPLEMENT_STATION_TIME: "Bổ sung mốc trạm bị thiếu",
  UPDATE_STATION_TIME: "Sửa giờ qua trạm",
  UPDATE_COMPETITION_STATUS: "Đổi trạng thái thi đấu",
  UPDATE_GUN_START: "Sửa giờ súng của wave",
  UPDATE_CLASSIFICATION: "Đổi giới tính hoặc nhóm tuổi phân hạng",
  SWAP_OR_REBIND_CHIP_BIB: "Đổi chip giữa hai VĐV",
};
export type Change = {
  action: CorrectionAction; maDangKy?: string; maTram?: string; timestampMoi?: string; maWave?: string; gunStartTimeMoi?: string;
  ttThiDauMoi?: "FINISHED" | "DNS" | "DNF" | "DSQ" | "WAVE_CANCELED"; gioiTinhPhanHangMoi?: "MALE" | "FEMALE"; maNhomTuoiMoi?: string;
  maDangKyA?: string; maChipMoiA?: string; maDangKyB?: string; maChipMoiB?: string;
};

/** "2026-12-17T05:30:41" giờ VN cho ô datetime-local, có giây. */
export function isoToLocal(iso?: string | null) {
  if (!iso) return "";
  return new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 19);
}
export function localToIso(v: string) {
  if (!v) return "";
  return new Date(`${v.length === 16 ? `${v}:00` : v}+07:00`).toISOString();
}
/** Giờ:phút:giây theo giờ VN. */
export function clock(iso?: string | null) {
  if (!iso) return "–";
  return new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(11, 19);
}

/** API-66: kết quả cần kiểm tra của một cự ly (tối đa 100). */
export function useAnomalies(maCuLy: string | undefined) {
  return useQuery({
    queryKey: ["anoms", maCuLy],
    enabled: !!maCuLy,
    queryFn: ({ signal }) => api<{ items: Anomaly[]; total: number; tramChuaDongBo: string[] }>(`/operator/distances/${maCuLy}/anomalies`, { query: { limit: 100 }, signal }),
  });
}

export type RosterItem = { maDangKy: string; soBib: string | null; hoTen?: string; maCuLy?: string; ttDuyet: string };
/** API-45 (chỉ Organizer): danh sách VĐV đã duyệt của một cự ly, để hiện tên theo mã đơn. */
export function useRoster(maGiai: string, maCuLy: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["roster", maGiai, maCuLy],
    enabled: enabled && !!maCuLy,
    queryFn: ({ signal }) => api<{ items: RosterItem[] }>(`/organizer/races/${maGiai}/registrations`, { query: { maCuLy, ttDuyet: "APPROVED", limit: 100 }, signal }),
  });
}

export type ReadLogs = {
  maDangKy: string;
  luotDocGoc: { id: string; checkpointId: string; readerId: string | null; chipId: string; deviceTimestamp: string; syncSource: string; isDuplicate: boolean }[];
  mocQuaTram: { checkpointId: string; rawTimestamp: string; syncSource: string; isAbnormal: boolean; rfidReview: string | null; passageStatus: string; verificationNote: string | null }[];
  phieuDuPhong: { id: string; createdAt: string; action: string; reason: string | null; afterData?: unknown }[];
  auditLog: { id: string; createdAt: string; action: string; reason: string | null }[];
};

export const SYNC_LABEL: Record<string, string> = {
  RFID_READER_LIVE: "Đầu đọc trực tiếp",
  RFID_READER_OFFLINE_SYNC: "Đầu đọc đồng bộ sau",
  FILE_IMPORT: "Nhập từ tệp",
  MANUAL_BACKUP: "Ghi chép dự phòng",
};

/** Chạy một thao tác ghi: giữ trạng thái bận, lỗi, thông báo xong và làm mới các truy vấn liên quan. */
export function useRun(keys: string[][]) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  async function run<T>(fn: () => Promise<T>, done: string | ((r: T) => string)) {
    setBusy(true);
    setErr("");
    setOk("");
    try {
      const r = await fn();
      setOk(typeof done === "string" ? done : done(r));
      keys.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      return r;
    } catch (e) {
      setErr(errorText(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, err, ok, run, setErr, setOk };
}

export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export type DisputeItem = {
  maKhieuNai: string; ttXuLy: DisputeState; loaiKhieuNai: string; createdAt: string;
  maDangKy?: string | null; maCuLy?: string | null; soBIB?: string | null; hoTen?: string | null; hanBoSung?: string | null;
};
export type StationMark = { maTram: string; tenTram: string | null; loaiTram: string; thuTu: number; thoiDiem: string | null };
export type DisputeDetail = DisputeItem & {
  moTa: string | null; lyDoQuyetDinh: string | null; hanBoSung: string | null;
  phienBanKhieuNai: number; phienBanHienHanh: number | null; phienBanDaDoiChieu: number | null;
  duLieuDeXuatSua: Change | null;
  lichSu: { id?: string; createdAt: string; action: string; reason?: string | null }[];
  tepMinhChungs: { tenTep: string | null; uploadedAt: string; signedUrl: string | null }[];
  maKQ_VDV?: string; maPTCM?: string | null;
  maDangKy?: string; maCuLy?: string; soBIB?: string | null; hoTen?: string | null;
  ketQuaHienHanh?: { ttThiDau: string; chipTimeSeconds: number | null; gunTimeSeconds: number | null } | null;
  mocQuaTram?: StationMark[];
  lanBoSung?: { noiDung: string | null; createdAt: string }[];
};
export function useDispute(id: string | undefined) {
  return useQuery({
    queryKey: ["dispute", id],
    enabled: !!id,
    queryFn: ({ signal }) => api<DisputeDetail>(`/disputes/${id}`, { signal }),
  });
}
export const DISPUTE_ACTION_LABEL: Record<string, string> = {
  DISPUTE_CREATED: "VĐV gửi khiếu nại",
  DISPUTE_SUBMITTED: "VĐV gửi khiếu nại",
  DISPUTE_SUPPLEMENTED: "VĐV bổ sung minh chứng",
  DISPUTE_RESOLVED: "Đã ra quyết định",
  DISPUTE_NEED_INFO: "Yêu cầu VĐV bổ sung",
  DISPUTE_ACCEPTED: "Chấp nhận khiếu nại",
  DISPUTE_REJECTED: "Từ chối khiếu nại",
  DISPUTE_EXPIRED: "Hết hạn bổ sung",
  RESULT_CORRECTED: "Đã hiệu chỉnh kết quả",
};
/** Ngày giờ ngắn kiểu 08:14, 17.12 theo giờ VN. */
export function stamp(iso?: string | null) {
  if (!iso) return "–";
  const s = new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString();
  return `${s.slice(11, 16)}, ${s.slice(8, 10)}.${s.slice(5, 7)}`;
}
