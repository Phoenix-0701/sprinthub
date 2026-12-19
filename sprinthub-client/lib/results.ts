"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export type Passage = { maTram: string; tenTram: string | null; thuTu: number; loaiTram: string; km: number; quaLuc: string };

type ProgressBase = {
  maGiai: string;
  maCuLy: string;
  cuLy: string;
  soBIB: string;
  hoTen: string;
  chieuDaiKm: number;
  daQuaKm: number;
  mocQuaTram: Passage[];
  choXacMinh: boolean;
  gunTimeRoundedSec: number | null;
  chipTimeRoundedSec: number | null;
  pace: string | null;
};

export type Progress =
  | { trangThai: "CHUA_MO"; message: string }
  | (ProgressBase & { trangThai: "TAM_THOI" })
  | (ProgressBase & {
      trangThai: "CHINH_THUC" | "DA_CAP_NHAT";
      ttThiDau: string;
      hangGioiTinh: number | null;
      hangNhomTuoi: number | null;
      version: { id: string; versionNumber: number; publishedAt: string | null };
      ketQuaChinhThucUrl: string;
    });

/** API-90 theo giải: tiến trình của một BIB. */
export function useProgress(maGiai: string, bib: string) {
  return useQuery({
    queryKey: ["progress", maGiai, bib],
    enabled: !!maGiai && !!bib,
    queryFn: ({ signal }) =>
      api<Progress>(`/public/races/${maGiai}/leaderboard`, { query: { soBIB: bib }, auth: false, signal }),
    refetchInterval: (q) => (q.state.data?.trangThai === "TAM_THOI" ? 30_000 : false),
  });
}

export type BoardItem = {
  soBIB: string | null;
  hoTen: string;
  cuLy: string;
  gioiTinh: "MALE" | "FEMALE" | "OTHER" | null;
  maNhomTuoi: string | null;
  nhomTuoi: string | null;
  ttThiDau: string;
  gunTimeRoundedSec: number | null;
  chipTimeRoundedSec: number | null;
  hangGioiTinh: number | null;
  hangNhomTuoi: number | null;
  hang: number | null;
  pace: string;
};
export type Board = {
  items: BoardItem[];
  total: number;
  page: number;
  limit: number;
  version: { id: string; versionNumber: number; publishedAt: string | null } | null;
};

/** API-90 theo cự ly: bảng xếp hạng. */
export function useBoard(maCuLy: string | undefined, q: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: ["board", maCuLy, q],
    enabled: !!maCuLy,
    queryFn: ({ signal }) => api<Board>(`/public/distances/${maCuLy}/leaderboard`, { query: q, auth: false, signal }),
    placeholderData: (prev) => prev,
  });
}

export type VersionList = { items: { id: string; versionNumber: number; publishedAt: string | null }[] } | { id: string; versionNumber: number; publishedAt: string | null }[];

/** API-89: các phiên bản kết quả đã công bố của một cự ly. */
export function useVersions(maCuLy: string | undefined) {
  return useQuery({
    queryKey: ["versions", maCuLy],
    enabled: !!maCuLy,
    queryFn: async ({ signal }) => {
      const r = await api<VersionList>(`/public/distances/${maCuLy}/result-versions`, { auth: false, signal });
      return Array.isArray(r) ? r : r.items ?? [];
    },
  });
}

export const STATUS_LABEL: Record<string, [string, string]> = {
  REGISTERED: ["Chưa xuất phát", "#56617A"],
  STARTED: ["Đang chạy", "#123F8C"],
  FINISHED: ["Hoàn thành", "#00695E"],
  NEEDS_VERIFICATION: ["Cần xác minh", "#7A4E00"],
  WAVE_CANCELED: ["Wave đã hủy", "#56617A"],
  DNS_PROPOSED: ["Đề xuất DNS", "#7A4E00"],
  DNF_PROPOSED: ["Đề xuất DNF", "#7A4E00"],
  DNS: ["DNS", "#56617A"],
  DNF: ["DNF", "#A8340A"],
  DSQ: ["DSQ", "#A8340A"],
};
