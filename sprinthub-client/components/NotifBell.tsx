"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { fmtDate, fmtTime } from "@/lib/format";
import { shortenIds } from "@/lib/messages";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";

type Notice = { id: string; raceId: string | null; title: string; message: string; createdAt: string; readAt: string | null };
type Inbox = { items: Notice[]; total: number; unreadCount: number; page: number; limit: number };

/** Chuông thông báo trên header: API-79, API-80, API-81. */
export default function NotifBell({ dark, align = "right" }: { dark?: boolean; align?: "left" | "right" }) {
  const qc = useQueryClient();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const inbox = useQuery({
    queryKey: ["inbox"],
    queryFn: ({ signal }) => api<Inbox>("/users/me/notifications", { query: { limit: 20 }, signal }),
    refetchInterval: 60_000,
  });
  const readOne = useMutation({
    mutationFn: (id: string) => api(`/users/me/notifications/${id}/read`, { method: "PATCH" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
  const readAll = useMutation({
    mutationFn: () => api("/users/me/notifications/read-all", { method: "PATCH" }),
    onMutate: () =>
      qc.setQueryData<Inbox>(["inbox"], (d) =>
        d ? { ...d, unreadCount: 0, items: d.items.map((m) => ({ ...m, readAt: m.readAt ?? new Date().toISOString() })) } : d,
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const items = inbox.data?.items ?? [];
  const unread = inbox.data?.unreadCount ?? 0;
  const fg = dark ? "#fff" : "#0F1A36";
  const ring = dark ? "#0F1A36" : "#fff";

  return (
    <div ref={ref} style={sx("position:relative;display:inline-flex;font-size:14px;line-height:1.45")}>
      <button
        type="button"
        aria-label={unread ? t("Thông báo, {n} chưa đọc", { n: unread }) : t("Thông báo")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={sx(`position:relative;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;background:transparent;border:none;border-radius:50%;color:${fg};cursor:pointer`)}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0112 0c0 4 1.5 6 2.5 7.5H3.5C4.5 15 6 13 6 9z" /><path d="M10 20a2.2 2.2 0 004 0" /></svg>
        {unread > 0 && (
          <span aria-hidden="true" style={sx(`position:absolute;top:6px;right:5px;min-width:17px;height:17px;padding:0 4px;background:#FF5A1F;color:#0F1A36;border:2px solid ${ring};border-radius:9px;font-size:10px;font-weight:800;line-height:13px;text-align:center`)}>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label={t("Thông báo")} className="fade-up" style={sx(`position:absolute;top:50px;${align}:0;z-index:50;width:min(360px,calc(100vw - 24px));background:#fff;color:#0F1A36;border:1px solid #E2E8F0;border-radius:8px;box-shadow:0 12px 32px rgba(15,26,54,.18);overflow:hidden`)}>
          <div style={sx("display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;border-bottom:1px solid #E2E8F0")}>
            <span style={sx("font-weight:700")}>{t("Thông báo")}</span>
            <button type="button" disabled={!unread} onClick={() => readAll.mutate()} style={sx("min-height:36px;padding:0;background:none;border:none;font-size:13px;font-weight:600;color:#0F1A36;text-decoration:underline;cursor:pointer")}>
              {t("Đánh dấu đã đọc tất cả")}
            </button>
          </div>
          {inbox.isLoading && <p style={sx("margin:0;padding:24px 14px;text-align:center;color:#56617A")}>{t("Đang tải...")}</p>}
          {inbox.isError && <p style={sx("margin:0;padding:24px 14px;text-align:center;color:#A8340A")}>{t("Không tải được thông báo.")}</p>}
          {inbox.isSuccess && items.length === 0 && <p style={sx("margin:0;padding:24px 14px;text-align:center;color:#56617A")}>{t("Chưa có thông báo nào.")}</p>}
          <div style={sx("max-height:360px;overflow-y:auto")}>
            {items.map((m) => {
              const isUnread = !m.readAt;
              return (
                <Link
                  key={m.id}
                  href={m.raceId ? `/giai/${m.raceId}` : "/cua-toi"}
                  onClick={() => {
                    if (isUnread) readOne.mutate(m.id);
                    setOpen(false);
                  }}
                  style={sx(`display:flex;gap:10px;padding:12px 14px;border-bottom:1px solid #EEF2F7;color:#0F1A36;text-decoration:none;background:${isUnread ? "#FFF7F3" : "#fff"};transition:background-color .15s`)}
                >
                  <span aria-hidden="true" style={sx(`flex:none;width:8px;height:8px;margin-top:6px;border-radius:50%;background:${isUnread ? "#FF5A1F" : "transparent"}`)} />
                  <span style={sx("min-width:0")}>
                    <span style={sx(`display:block;font-weight:${isUnread ? 700 : 500}`)}>{m.title}</span>
                    <span style={sx("display:block;color:#3A4663;font-size:13px;text-wrap:pretty")}>{shortenIds(m.message)}</span>
                    <span style={sx("display:block;color:#56617A;font-size:12px;margin-top:2px")}>{fmtDate(m.createdAt)}, {fmtTime(m.createdAt)}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
