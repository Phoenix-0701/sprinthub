"use client";

import { useSyncExternalStore } from "react";

export type Role = "RUNNER" | "ORGANIZER" | "TECHNICAL_SPECIALIST" | "FIELD_STAFF";

export type Profile = {
  id: string;
  email: string;
  hoTen: string;
  googleLinked: boolean;
  hasPassword: boolean;
  gioiTinh: "MALE" | "FEMALE" | "OTHER" | null;
  ngaySinh: string | null;
  sdt: string | null;
  trangThaiTK: string;
  emailVerifiedAt: string | null;
  quocTich: string | null;
  cauLacBo: string | null;
  tenLHKC: string | null;
  sdtLHKC: string | null;
  quanHeLHKC: string | null;
  roles: Role[];
};

export type AssignedRace = {
  maGiai: string;
  chucDanh: "PTCM" | "STAFF";
  quyenChuyenMon: string[];
  loaiNhiemVu: string | null;
  assignedCheckpointIds: string[];
  redirectUrl: string;
};

export type Session = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: Profile;
  assignedRaces: AssignedRace[];
};

const KEY = "sprinthub.session";
const listeners = new Set<() => void>();
let cached: Session | null | undefined;

function read(): Session | null {
  if (cached !== undefined) return cached;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    cached = raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    cached = null;
  }
  return cached;
}

function emit() {
  listeners.forEach((l) => l());
}

export const session = {
  get: read,
  /** Đọc lại từ localStorage, bỏ qua bản nhớ tạm (tab khác có thể vừa ghi). */
  reload() {
    cached = undefined;
    return read();
  },
  set(s: Session) {
    cached = s;
    window.localStorage.setItem(KEY, JSON.stringify(s));
    emit();
  },
  update(patch: Partial<Session>) {
    const cur = read();
    if (cur) session.set({ ...cur, ...patch });
  },
  clear() {
    cached = null;
    window.localStorage.removeItem(KEY);
    emit();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) {
        cached = undefined;
        l();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(l);
      window.removeEventListener("storage", onStorage);
    };
  },
};

/** Phiên đăng nhập hiện tại. `undefined` khi đang render ở server (chưa biết). */
export function useSession(): Session | null | undefined {
  return useSyncExternalStore(
    session.subscribe,
    () => read(),
    () => undefined,
  );
}

/** Tài khoản được vào khu quản lý giải: Ban tổ chức hoặc Phụ trách chuyên môn. */
export function canManage(user: Profile | null | undefined): boolean {
  return !!user && (user.roles.includes("ORGANIZER") || user.roles.includes("TECHNICAL_SPECIALIST"));
}

export function homeFor(user: Profile | null | undefined): string {
  if (!user) return "/dang-nhap";
  if (user.roles.includes("ORGANIZER")) return "/quan-ly";
  if (user.roles.includes("TECHNICAL_SPECIALIST")) return "/quan-ly";
  if (user.roles.includes("FIELD_STAFF")) return "/staff";
  return "/cua-toi";
}
