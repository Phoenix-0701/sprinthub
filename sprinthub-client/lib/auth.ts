"use client";
import { useSyncExternalStore } from "react";

import { api } from "./api";
import { tr } from "./i18n";
import { session, type AssignedRace, type Profile } from "./session";

type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  user: Profile;
  assignedRaces: AssignedRace[];
};

/** API-04 */
export async function login(email: string, password: string) {
  const r = await api<LoginResponse>("/auth/login", { method: "POST", body: { email, password }, auth: false });
  return saveLogin(r);
}

export type GoogleConfig = { clientId: string | null; nonce: string | null };
export function googleConfig(signal: AbortSignal) {
  return api<GoogleConfig>("/auth/google/config", { auth: false, signal });
}
export async function loginGoogle(credential: string) {
  const r = await api<LoginResponse>("/auth/google/login", { method: "POST", auth: false, body: { credential } });
  return saveLogin(r);
}
export async function linkGoogle(credential: string) {
  await api<{ message: string }>("/auth/google/link", { method: "POST", body: { credential } });
  const user = session.get()?.user;
  if (user) session.update({ user: { ...user, googleLinked: true } });
}

function saveLogin(r: LoginResponse) {
  session.set({
    accessToken: r.accessToken,
    refreshToken: r.refreshToken,
    expiresAt: Date.now() + r.expiresIn * 1000,
    user: r.user,
    assignedRaces: r.assignedRaces ?? [],
  });
  return r;
}

/** API-06 */
export async function logout(allDevices = false) {
  const s = session.get();
  if (s) {
    try {
      await api("/auth/logout", { method: "POST", body: { refreshToken: s.refreshToken, allDevices } });
    } catch {
      // Phiên có thể đã hết hạn; vẫn xóa ở máy này.
    }
  }
  session.clear();
}

/** API-01 */
export function register(body: { email: string; password: string; confirmPassword: string; hoTen: string; sdt: string; vaiTro: "RUNNER" | "ORGANIZER" }) {
  return api<{ message: string }>("/auth/register", { method: "POST", body, auth: false });
}
/** API-02 */
export function verifyEmail(token: string) {
  return api<{ message: string }>("/auth/verify-email", { method: "POST", body: { token }, auth: false });
}
/** API-03 */
export function resendVerification(email: string) {
  return api<{ message: string }>("/auth/resend-verification", { method: "POST", body: { email }, auth: false });
}
/** API-07 */
export function forgotPassword(email: string) {
  return api<{ message: string }>("/auth/forgot-password", { method: "POST", body: { email }, auth: false });
}
/** API-08 */
export function resetPassword(token: string, newPassword: string, confirmPassword: string) {
  return api<{ message: string }>("/auth/reset-password", {
    method: "POST",
    body: { token, newPassword, confirmPassword },
    auth: false,
  });
}
/** API-11 */
export function acceptInvitation(invitationToken: string) {
  return api<{ message: string; maGiai: string; chucDanh: "PTCM" | "STAFF" }>("/auth/accept-invitation", {
    method: "POST",
    body: { invitationToken },
  });
}

/** API-96 + API-09: cập nhật phân công và vai trò trong phiên hiện tại, không cần đăng nhập lại. */
export async function refreshAssignments() {
  const [a, user] = await Promise.all([
    api<{ assignedRaces: AssignedRace[] }>("/users/me/assignments"),
    api<Profile>("/users/me/profile"),
  ]);
  session.update({ assignedRaces: a.assignedRaces, user });
  return a.assignedRaces;
}

/** API-97: đổi mật khẩu khi đã đăng nhập. Phiên hiện tại được giữ. */
export function changePassword(currentPassword: string, newPassword: string, confirmPassword: string) {
  return api<{ message: string }>("/users/me/password", { method: "PUT", body: { currentPassword, newPassword, confirmPassword } });
}

/** Token trong đường dẫn email có dạng #token=... */
export function tokenFromHash(): string {
  if (typeof window === "undefined") return "";
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  return h.get("token") ?? new URLSearchParams(window.location.search).get("token") ?? "";
}

/** Luật mật khẩu của back-end: 12 đến 128 ký tự. Thêm gợi ý có chữ và số theo thiết kế. */
export function passwordRules(pw: string) {
  return [
    { label: tr("Ít nhất 12 ký tự"), ok: pw.length >= 12 && pw.length <= 128 },
    { label: tr("Có chữ và số"), ok: /[A-Za-zÀ-ỹ]/.test(pw) && /\d/.test(pw) },
  ];
}

const subscribeHash = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};
/** Mã trong đường dẫn email. `null` khi đang render ở server. */
export function useHashToken(): string | null {
  return useSyncExternalStore(subscribeHash, tokenFromHash, () => null);
}
