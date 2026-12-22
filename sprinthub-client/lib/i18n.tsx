"use client";

import { createContext, useContext } from "react";
import { EN } from "./en";

/**
 * Song ngữ VI/EN. Văn bản gốc tiếng Việt chính là khóa: t("Đăng nhập") trả "Sign in" khi đang ở EN.
 * Chuỗi có biến dùng {ten}: t("Còn {n} suất", { n: 5 }). Chuỗi chưa dịch thì giữ tiếng Việt.
 */
export type Lang = "vi" | "en";
type Vars = Record<string, string | number>;

const Ctx = createContext<Lang>("vi");
// shortcut: module-level copy for tr() in non-React helpers; on the server it is shared across requests, move to context-only if mixed-language SSR flashes show up.
let current: Lang = "vi";
// Gọi trong render có chủ đích: tr() ở các hàm lib phải cho cùng kết quả với t() ngay lần render đầu (kể cả SSR), tránh lệch hydrate.
const syncCurrent = (lang: Lang) => {
  current = lang;
};

export function LangProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  syncCurrent(lang);
  return <Ctx.Provider value={lang}>{children}</Ctx.Provider>;
}

function pick(lang: Lang, vi: string, vars?: Vars) {
  const s = lang === "en" ? EN[vi] ?? vi : vi;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Ngôn ngữ hiện tại cho hàm lib (định dạng số, tiền). */
export const currentLang = () => current;

/** Dùng ngoài component (lib, hằng số tính lúc gọi). */
export const tr =(vi: string, vars?: Vars) => pick(current, vi, vars);

export function useT() {
  const lang = useContext(Ctx);
  return { lang, t: (vi: string, vars?: Vars) => pick(lang, vi, vars) };
}

/** Lưu lựa chọn vào cookie rồi tải lại để mọi phần (kể cả hàm ngoài React) đổi theo. */
export function setLang(lang: Lang) {
  document.cookie = `lang=${lang};path=/;max-age=31536000;samesite=lax`;
  window.location.reload();
}
