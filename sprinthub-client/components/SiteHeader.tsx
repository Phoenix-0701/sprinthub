"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { logout } from "@/lib/auth";
import { canManage, homeFor, useSession } from "@/lib/session";
import { sx } from "@/lib/sx";
import NotifBell from "./NotifBell";

export type NavKey = "races" | "ranking" | "lookup" | "org";

const NAV: [NavKey, string, string][] = [
  ["races", "Giải chạy", "/giai"],
  ["ranking", "Kết quả", "/ket-qua"],
  ["lookup", "Tra cứu BIB", "/tra-cuu"],
  ["org", "Tổ chức giải", "/quan-ly"],
];

export default function SiteHeader({ active, hideSearch }: { active?: NavKey; hideSearch?: boolean }) {
  const s = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const user = s?.user;
  // "Tổ chức giải" chỉ hiện với tài khoản Ban tổ chức / Phụ trách chuyên môn
  const nav = canManage(user) ? NAV : NAV.filter((n) => n[0] !== "org");
  const name = user?.hoTen ?? "";
  const initial = name.trim().split(/\s+/).pop()?.slice(0, 1).toUpperCase() ?? "";
  const shortName = name.trim().split(/\s+/).slice(-2).join(" ");

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const doLogout = async () => {
    setMenu(false);
    await logout();
    router.push("/");
  };

  const navLink = (n: (typeof NAV)[number]) => {
    const on = n[0] === active;
    return (
      <Link
        key={n[0]}
        href={n[2]}
        aria-current={on ? "page" : undefined}
        style={sx(`display:inline-flex;align-items:center;min-height:44px;padding:0 10px;color:#fff;font-weight:${on ? 700 : 500};text-decoration:none;white-space:nowrap;border-bottom:2px solid ${on ? "#FF5A1F" : "transparent"};transition:border-color .2s`)}
      >
        {n[1]}
      </Link>
    );
  };

  return (
    <header style={sx("background:#0F1A36;color:#fff;font-size:14px;line-height:1.4;position:relative;z-index:40;border-bottom:4px solid #FF5A1F")}>
      <div style={sx("max-width:1320px;margin:0 auto;padding:6px clamp(12px,2vw,24px);display:flex;align-items:center;gap:16px")}>
        <Link href="/" style={sx("display:inline-flex;align-items:center;gap:8px;min-height:44px;color:#fff;text-decoration:none;flex:none")}>
          <span aria-hidden="true" style={sx("width:14px;height:22px;background:repeating-linear-gradient(-45deg,#FF5A1F 0 3px,transparent 3px 6px)")} />
          <span style={sx("font-family:var(--font-display),sans-serif;font-style:italic;font-weight:800;font-size:24px;letter-spacing:.01em;text-transform:uppercase;white-space:nowrap;line-height:1")}>Sprinthub</span>
        </Link>
        {!hideSearch && (
          <form
            className="hide-sm"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              router.push(`/giai${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
            }}
            style={sx("flex:0 1 300px;display:flex;align-items:center;gap:8px;height:40px;padding:0 10px;background:#fff;color:#0F1A36;border-radius:6px")}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#56617A" strokeWidth="1.8" aria-hidden="true"><path d="M7 2a5 5 0 110 10A5 5 0 017 2zM11 11l3.5 3.5" /></svg>
            <label htmlFor="hdr-q" className="sr-only">Tìm giải chạy</label>
            <input id="hdr-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm giải chạy, địa điểm" style={sx("flex:1 1 auto;min-width:0;border:none;background:transparent;color:#0F1A36;outline:none")} />
          </form>
        )}
        <nav className="hide-sm" aria-label="Điều hướng chính" style={sx("display:flex;gap:2px;flex:1 1 auto")}>
          {nav.map(navLink)}
        </nav>
        {s === null && (
          <div className="hide-sm" style={sx("display:flex;align-items:center;gap:6px;margin-left:auto;flex:none")}>
            <Link href="/dang-nhap" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 10px;color:#fff;font-weight:600;text-decoration:none")}>Đăng nhập</Link>
            <Link href="/dang-ky" style={sx("display:inline-flex;align-items:center;min-height:40px;padding:0 14px;border:1px solid #fff;color:#fff;font-weight:600;text-decoration:none;border-radius:6px")}>Tạo tài khoản</Link>
          </div>
        )}
        {user && (
          <div style={sx("display:flex;align-items:center;gap:4px;margin-left:auto;flex:none")}>
            <NotifBell dark />
            <div ref={menuRef} className="hide-sm" style={sx("position:relative")}>
              <button
                type="button"
                aria-expanded={menu}
                aria-haspopup="menu"
                onClick={() => setMenu(!menu)}
                style={sx("display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 0 0 4px;background:none;border:none;color:#fff;font-weight:600;cursor:pointer")}
              >
                <span aria-hidden="true" style={sx("display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;background:#2F3F6B;color:#fff;border:2px solid #FF5A1F;border-radius:50%;font-size:13px;font-weight:700")}>{initial}</span>
                {shortName}
              </button>
              {menu && (
                <div role="menu" className="fade-up" style={sx("position:absolute;right:0;top:50px;z-index:50;min-width:200px;background:#fff;color:#0F1A36;border:1px solid #E2E8F0;border-radius:8px;box-shadow:0 12px 32px rgba(15,26,54,.18);overflow:hidden")}>
                  <Link role="menuitem" href={homeFor(user)} onClick={() => setMenu(false)} style={sx("display:flex;align-items:center;min-height:44px;padding:0 14px;font-weight:600;text-decoration:none;border-bottom:1px solid #EEF2F7")}>
                    {user.roles.includes("ORGANIZER") || user.roles.includes("TECHNICAL_SPECIALIST") ? "Trang quản lý" : user.roles.includes("FIELD_STAFF") ? "Công việc của tôi" : "Trang của tôi"}
                  </Link>
                  <button role="menuitem" type="button" onClick={doLogout} style={sx("display:flex;align-items:center;width:100%;min-height:44px;padding:0 14px;background:none;border:none;color:#A8340A;font-weight:700;cursor:pointer;text-align:left")}>Đăng xuất</button>
                </div>
              )}
            </div>
          </div>
        )}
        <button
          className="show-sm"
          type="button"
          aria-label="Mở menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          style={sx(`margin-left:${user ? "0" : "auto"};align-items:center;justify-content:center;width:44px;height:44px;background:transparent;border:1px solid #fff;border-radius:6px;color:#fff;cursor:pointer`)}
        >
          <svg width="20" height="20" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 6h16M3 11h16M3 16h16" /></svg>
        </button>
      </div>
      {open && (
        <div className="show-sm fade-up" style={sx("flex-direction:column;padding:0 12px 10px")}>
          {nav.map((n) => (
            <Link key={n[0]} href={n[2]} style={sx("display:flex;align-items:center;min-height:44px;color:#fff;font-weight:600;text-decoration:none;border-top:1px solid #2A3A63")}>{n[1]}</Link>
          ))}
          {s === null && (
            <>
              <Link href="/dang-nhap" style={sx("display:flex;align-items:center;min-height:44px;color:#fff;font-weight:600;text-decoration:none;border-top:1px solid #2A3A63")}>Đăng nhập</Link>
              <Link href="/dang-ky" style={sx("display:flex;align-items:center;min-height:44px;color:#fff;font-weight:600;text-decoration:none;border-top:1px solid #2A3A63")}>Tạo tài khoản</Link>
            </>
          )}
          {user && (
            <>
              <Link href={homeFor(user)} style={sx("display:flex;align-items:center;min-height:44px;color:#fff;font-weight:600;text-decoration:none;border-top:1px solid #2A3A63")}>Trang của tôi</Link>
              <button type="button" onClick={doLogout} style={sx("display:flex;align-items:center;min-height:44px;padding:0;background:none;border:none;border-top:1px solid #2A3A63;color:#FF8A66;font-weight:700;cursor:pointer;text-align:left")}>Đăng xuất</button>
            </>
          )}
        </div>
      )}
    </header>
  );
}
