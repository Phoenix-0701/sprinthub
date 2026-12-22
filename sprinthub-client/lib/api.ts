"use client";

import { tr } from "./i18n";
import { session, type Session } from "./session";
import { translateMessage } from "./messages";

/** Mọi lời gọi API đi qua đây. Next chuyển /api/v1 sang back-end (xem next.config.ts). */
export const API_BASE = "/api/v1";

export class ApiError extends Error {
  status: number;
  code: string;
  details: string[];
  constructor(status: number, code: string, message: string | string[]) {
    const list = (Array.isArray(message) ? message : [message]).map(translateMessage);
    super(list.join(" "));
    this.status = status;
    this.code = code;
    this.details = list;
  }
}

type Options = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** true: gửi kèm access token (mặc định true nếu đang đăng nhập). */
  auth?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
};

function buildUrl(path: string, query?: Options["query"]) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === "") continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return `${API_BASE}${path}${s ? `?${s}` : ""}`;
}

/* Back-end chạy gói miễn phí nên ngủ khi vắng khách, lượt gọi đầu phải chờ khoảng một phút. Đếm lượt chờ quá lâu để giao diện báo cho người dùng. */
const SLOW_MS = 4000;
let slow = 0;
let calls = 0;
const slowListeners = new Set<() => void>();
export const slowCalls = {
  count: () => slow,
  /** Trang đã gọi API lần nào chưa. */
  any: () => calls > 0,
  subscribe: (fn: () => void) => {
    slowListeners.add(fn);
    return () => void slowListeners.delete(fn);
  },
};
const addSlow = (n: number) => {
  slow += n;
  slowListeners.forEach((fn) => fn());
};

async function send(path: string, opts: Options, token?: string) {
  calls++;
  let late = false;
  // Tải tệp lên vốn lâu, không tính.
  const timer = opts.body instanceof FormData ? undefined : setTimeout(() => {
    late = true;
    addSlow(1);
  }, SLOW_MS);
  try {
    return await request(path, opts, token);
  } finally {
    clearTimeout(timer);
    if (late) addSlow(-1);
  }
}

async function request(path: string, opts: Options, token?: string) {
  const isForm = typeof FormData !== "undefined" && opts.body instanceof FormData;
  const headers: Record<string, string> = { Accept: "application/json", ...opts.headers };
  if (opts.body !== undefined && !isForm) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(buildUrl(path, opts.query), {
    method: opts.method ?? "GET",
    headers,
    body:
      opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
    signal: opts.signal,
  });
}

async function parse<T>(res: Response): Promise<T> {
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) {
    const d = (data ?? {}) as { code?: string; message?: string | string[] };
    throw new ApiError(res.status, d.code ?? "HTTP_ERROR", d.message ?? friendly(res.status));
  }
  return data as T;
}

function safeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function friendly(status: number) {
  if (status === 0 || status >= 502) return tr("Máy chủ chưa phản hồi. Hãy thử lại sau ít giây.");
  if (status === 429) return tr("Bạn thao tác quá nhanh, hãy thử lại sau ít phút.");
  return tr("Có lỗi xảy ra, hãy thử lại.");
}

// Chỉ một lời gọi làm mới token chạy tại một thời điểm, trên mọi tab: server thu hồi cả phiên nếu một refresh token bị gửi hai lần.
let refreshing: Promise<Session | null> | null = null;

async function acrossTabs<T>(fn: () => Promise<T>): Promise<T> {
  // navigator.locks chỉ có trong secure context (https hoặc localhost).
  return typeof navigator !== "undefined" && navigator.locks
    ? await navigator.locks.request("sprinthub-refresh", fn)
    : fn();
}

async function refreshSession(): Promise<Session | null> {
  const stale = session.get()?.refreshToken;
  if (!stale) return null;
  refreshing ??= acrossTabs(async () => {
    // Tab khác có thể vừa làm mới xong trong lúc chờ lock: dùng luôn phiên đó.
    const current = session.reload();
    if (!current || current.refreshToken !== stale) return current;
    try {
      const res = await send("/auth/refresh", { method: "POST", body: { refreshToken: current.refreshToken } });
      if (!res.ok) {
        session.clear();
        return null;
      }
      const t = (await res.json()) as { accessToken: string; refreshToken: string; expiresIn: number };
      const next = { ...current, ...t, expiresAt: Date.now() + t.expiresIn * 1000 };
      session.set(next);
      return next;
    } catch {
      return null;
    }
  }).finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
  let current = session.get();
  const useAuth = opts.auth ?? !!current;
  if (useAuth && current && current.expiresAt - Date.now() < 15_000) current = await refreshSession();
  let res: Response;
  try {
    res = await send(path, opts, useAuth ? current?.accessToken : undefined);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "NETWORK", friendly(0));
  }
  if (res.status === 401 && useAuth && current) {
    const next = await refreshSession();
    if (next) res = await send(path, opts, next.accessToken);
  }
  return parse<T>(res);
}

/** Tải tệp cần đăng nhập (ví dụ PDF chứng nhận). `path` có thể kèm sẵn tiền tố /api/v1. */
export async function apiBlob(path: string, method: "GET" | "POST" = "GET"): Promise<Blob> {
  const rel = path.startsWith(API_BASE) ? path.slice(API_BASE.length) : path;
  let current = session.get();
  if (current && current.expiresAt - Date.now() < 15_000) current = await refreshSession();
  let res = await send(rel, { method }, current?.accessToken);
  if (res.status === 401 && current) {
    const next = await refreshSession();
    if (next) res = await send(rel, { method }, next.accessToken);
  }
  if (!res.ok) await parse(res);
  return res.blob();
}

/** Lưu một Blob thành tệp tải về. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return tr("Có lỗi xảy ra, hãy thử lại.");
}
