"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { logout } from "@/lib/auth";
import { canManage, useSession, type Profile } from "@/lib/session";
import { sx } from "@/lib/sx";
import { LangSwitch, Logo } from "./Brand";
import { useT } from "@/lib/i18n";
import NotifBell from "./NotifBell";

export type NavKey = "races" | "ranking" | "lookup" | "help" | "org";

const NAV: [NavKey, string, string][] = [
  ["races", "Giải chạy", "/giai"],
  ["ranking", "Kết quả", "/ket-qua"],
  ["lookup", "Tra cứu BIB", "/tra-cuu"],
  ["help", "Trợ giúp", "/tro-giup"],
  ["org", "Tổ chức giải", "/quan-ly"],
];

const ROLE_LABEL: [Profile["roles"][number], string][] = [
  ["ORGANIZER", "Ban tổ chức"],
  ["TECHNICAL_SPECIALIST", "Phụ trách chuyên môn"],
  ["FIELD_STAFF", "Nhân viên"],
  ["RUNNER", "VĐV"],
];

/** Lối tắt trong menu tài khoản, theo vai trò. Dùng chung cho menu máy tính và điện thoại. */
function accountLinks(user: Profile): [string, string][] {
  const has = (r: Profile["roles"][number]) => user.roles.includes(r);
  return [
    ...(canManage(user) ? [["Trang quản lý", "/quan-ly"]] : []),
    ...(has("FIELD_STAFF") ? [["Công việc của tôi", "/staff"]] : []),
    ...(has("RUNNER") ? [["Giải của tôi", "/cua-toi"], ["Kết quả và chứng nhận", "/cua-toi?tab=results"]] : []),
    ["Hồ sơ và tài khoản", "/cua-toi?tab=profile"],
  ] as [string, string][];
}

const row = sx("display:flex;align-items:center;min-height:48px;color:#fff;font-size:16px;font-weight:600;text-decoration:none;border-top:1px solid #2A3A63");

export default function SiteHeader({ active, hideSearch }: { active?: NavKey; hideSearch?: boolean }) {
  const s = useSession();
  const { t } = useT();
  const router = useRouter();
  const [open, setOpen] = useState<"account" | "nav" | null>(null);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLElement>(null);
  const user = s?.user;
  // "Tổ chức giải" chỉ hiện với tài khoản Ban tổ chức / Phụ trách chuyên môn
  const nav = canManage(user) ? NAV : NAV.filter((n) => n[0] !== "org");
  const name = user?.hoTen ?? "";
  const initial = name.trim().split(/\s+/).pop()?.slice(0, 1).toUpperCase() ?? "";
  const shortName = name.trim().split(/\s+/).slice(-2).join(" ");
  const role = ROLE_LABEL.find(([r]) => user?.roles.includes(r))?.[1];

  // Đóng menu đang mở khi bấm ra ngoài hoặc nhấn Escape (trả focus về nút mở).
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => {
      if (!ref.current?.querySelector(`[data-menu=${open}]`)?.contains(e.target as Node) && !(e.target as Element).closest?.("[data-toggle]")) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(null);
      ref.current?.querySelector<HTMLElement>(`[data-toggle=${open}]`)?.focus();
    };
    document.addEventListener("mousedown", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", out);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const toggle = (k: "account" | "nav") => setOpen(open === k ? null : k);
  const doLogout = async () => {
    setOpen(null);
    await logout();
    router.push("/");
  };

  const search = (id: string, className?: string) => (
    <form
      className={className}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        setOpen(null);
        router.push(`/giai${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
      }}
      style={sx("flex:0 1 280px;min-width:0;display:flex;align-items:center;gap:8px;height:44px;padding:0 10px;background:#fff;color:#0F1A36;border-radius:6px")}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#56617A" strokeWidth="1.8" aria-hidden="true" style={sx("flex:none")}><path d="M7 2a5 5 0 110 10A5 5 0 017 2zM11 11l3.5 3.5" /></svg>
      <label htmlFor={id} className="sr-only">{t("Tìm giải chạy")}</label>
      <input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Tìm giải chạy, địa điểm")} style={sx("flex:1 1 auto;min-width:0;border:none;background:transparent;color:#0F1A36;outline:none")} />
    </form>
  );

  const identity = (sub: string) => (
    <>
      <span style={sx("display:block;font-weight:700;overflow-wrap:anywhere")}>{name}</span>
      <span style={sx(`display:block;font-size:13px;color:${sub};overflow-wrap:anywhere`)}>{user?.email}</span>
      {role && <span style={sx(`display:block;font-size:13px;color:${sub}`)}>{t(role)}</span>}
    </>
  );

  return (
    <>
      <a href="#noi-dung" className="skip-link">{t("Bỏ qua đến nội dung")}</a>
      <header ref={ref} style={sx("background:#0F1A36;color:#fff;font-size:15px;line-height:1.4;position:sticky;top:0;z-index:40;border-bottom:4px solid #FF5A1F")}>
        <div style={sx("max-width:1320px;margin:0 auto;padding:6px clamp(16px,3vw,48px);display:flex;align-items:center;gap:16px")}>
          <Logo />
          <nav className="hide-md" aria-label={t("Điều hướng chính")} style={sx("display:flex;gap:4px;flex:none")}>
            {nav.map(([k, label, href]) => (
              <Link
                key={k}
                className="nav-link"
                href={href}
                aria-current={k === active ? "page" : undefined}
                style={sx(`display:inline-flex;align-items:center;min-height:44px;padding:0 10px;color:#fff;font-weight:${k === active ? 700 : 500};text-decoration:none;white-space:nowrap`)}
              >
                {t(label)}
              </Link>
            ))}
          </nav>
          <div style={sx("flex:1 1 auto;min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:12px")}>
            {!hideSearch && search("hdr-q", "hide-lg")}
            {s === null && (
              <div className="hide-md" style={sx("display:flex;align-items:center;gap:8px;flex:none")}>
                <Link className="nav-link" href="/dang-nhap" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 10px;color:#fff;font-weight:600;text-decoration:none;white-space:nowrap")}>{t("Đăng nhập")}</Link>
                <Link href="/dang-ky" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 16px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;white-space:nowrap;border-radius:6px")}>{t("Tạo tài khoản")}</Link>
              </div>
            )}
            {user && (
              <>
                <NotifBell dark />
                <div className="hide-md" data-menu="account" style={sx("position:relative;flex:none")}>
                  <button
                    type="button"
                    data-toggle="account"
                    aria-expanded={open === "account"}
                    aria-controls="menu-tai-khoan"
                    onClick={() => toggle("account")}
                    style={sx("display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 0 0 4px;background:none;border:none;color:#fff;font-weight:600;cursor:pointer")}
                  >
                    <span aria-hidden="true" style={sx("display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;background:#2F3F6B;color:#fff;border:2px solid #FF5A1F;border-radius:50%;font-size:13px;font-weight:700")}>{initial}</span>
                    <span style={sx("max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap")}>{shortName}</span>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M3 6l5 5 5-5" /></svg>
                  </button>
                  {open === "account" && (
                    <div id="menu-tai-khoan" className="fade-up" style={sx("position:absolute;right:0;top:50px;z-index:50;width:260px;background:#fff;color:#0F1A36;border:1px solid #E2E8F0;border-radius:8px;box-shadow:0 12px 32px rgba(15,26,54,.18)")}>
                      <div style={sx("padding:12px 14px;border-bottom:1px solid #E2E8F0")}>{identity("#56617A")}</div>
                      {accountLinks(user).map(([label, href]) => (
                        <Link key={href} className="menu-item" href={href} onClick={() => setOpen(null)} style={sx("display:flex;align-items:center;min-height:44px;padding:0 14px;font-weight:600;text-decoration:none")}>{t(label)}</Link>
                      ))}
                      <button className="menu-item" type="button" onClick={doLogout} style={sx("display:flex;align-items:center;width:100%;min-height:44px;padding:0 14px;background:none;border:none;border-top:1px solid #E2E8F0;color:#A8340A;font-weight:700;cursor:pointer;text-align:left")}>{t("Đăng xuất")}</button>
                    </div>
                  )}
                </div>
              </>
            )}
            <span className="hide-md" style={sx("display:inline-flex;flex:none")}><LangSwitch /></span>
            <button
              className="show-md"
              type="button"
              data-toggle="nav"
              aria-label={open === "nav" ? t("Đóng menu") : t("Mở menu")}
              aria-expanded={open === "nav"}
              aria-controls="menu-chinh"
              onClick={() => toggle("nav")}
              style={sx("flex:none;align-items:center;justify-content:center;width:44px;height:44px;padding:0;background:transparent;border:1px solid #6E7C9A;border-radius:6px;color:#fff;cursor:pointer")}
            >
              <svg width="20" height="20" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={open === "nav" ? "M4 4l14 14M18 4L4 18" : "M3 6h16M3 11h16M3 16h16"} /></svg>
            </button>
          </div>
        </div>
        {open === "nav" && (
          <div
            id="menu-chinh"
            data-menu="nav"
            className="show-md fade-up"
            onClick={(e) => (e.target as Element).closest("a") && setOpen(null)}
            style={sx("position:absolute;left:0;right:0;top:100%;flex-direction:column;max-height:calc(100dvh - 60px);overflow-y:auto;padding:12px clamp(16px,3vw,48px) 20px;background:#0F1A36;border-bottom:4px solid #FF5A1F")}
          >
            <div style={sx("flex:none;display:grid;margin-bottom:12px")}>{search("hdr-q-menu")}</div>
            <nav aria-label={t("Điều hướng chính")}>
              {nav.map(([k, label, href]) => (
                <Link key={k} href={href} aria-current={k === active ? "page" : undefined} style={{ ...row, ...(k === active && { boxShadow: "inset 4px 0 0 #FF5A1F", paddingLeft: 14 }) }}>{t(label)}</Link>
              ))}
            </nav>
            {s === null && (
              <div style={sx("display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:16px 0;border-top:1px solid #2A3A63")}>
                <Link href="/dang-nhap" style={sx("display:flex;align-items:center;justify-content:center;min-height:48px;border:1px solid #fff;color:#fff;font-weight:700;text-decoration:none")}>{t("Đăng nhập")}</Link>
                <Link href="/dang-ky" style={sx("display:flex;align-items:center;justify-content:center;min-height:48px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none")}>{t("Tạo tài khoản")}</Link>
              </div>
            )}
            {user && (
              <div style={sx("margin-top:12px;padding-top:12px;border-top:4px solid #2A3A63")}>
                <div style={sx("padding-bottom:12px")}>{identity("#C3CDE0")}</div>
                {/* "Trang quản lý" đã có ở mục Tổ chức giải phía trên */}
                {accountLinks(user).filter(([, href]) => href !== "/quan-ly").map(([label, href]) => <Link key={href} href={href} style={row}>{t(label)}</Link>)}
                <button type="button" onClick={doLogout} style={{ ...row, width: "100%", padding: 0, background: "none", color: "#FF8A66", fontWeight: 700, cursor: "pointer", textAlign: "left" }}>{t("Đăng xuất")}</button>
              </div>
            )}
            <div style={sx("display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:16px;border-top:1px solid #2A3A63;color:#C3CDE0")}>{t("Ngôn ngữ")}<LangSwitch /></div>
          </div>
        )}
      </header>
    </>
  );
}
