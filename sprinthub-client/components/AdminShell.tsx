"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { logout } from "@/lib/auth";
import { useMyRaces } from "@/lib/organizer";
import type { RaceDetail } from "@/lib/races";
import { useSession } from "@/lib/session";
import { sx } from "@/lib/sx";
import NotifBell from "./NotifBell";
import RefreshAssignments from "./RefreshAssignments";

/** Mục menu của khu quản lý: [khóa, nhãn, đường dẫn con, đã dựng chưa]. */
type Item = [string, string, string];
const GROUPS: [string, Item[]][] = [
  ["Bắt đầu", [["home", "Tổng quan", ""]]],
  ["Thiết lập giải", [["edit", "Thông tin giải", "/thong-tin"], ["team", "Nhân sự, phân quyền", "/nhan-su"]]],
  ["Trước ngày chạy", [["reg", "Đăng ký và BIB", "/dang-ky"], ["noti", "Thông báo", "/thong-bao"]]],
  ["Ngày chạy", [["ops", "Điều hành", "/dieu-hanh"]]],
  ["Sau giải", [["res", "Kết quả, công bố", "/ket-qua"], ["disp", "Khiếu nại", "/khieu-nai"], ["stat", "Thống kê, báo cáo", "/thong-ke"], ["cert", "Mẫu chứng nhận", "/chung-nhan"]]],
];

/** Menu của Phụ trách chuyên môn: chỉ phần chuyên môn của giải được phân công. */
const PTCM_GROUPS: [string, Item[]][] = [
  ["Bắt đầu", [["home", "Việc của tôi", ""]]],
  ["Ngày chạy", [["ops", "Điều hành", "/dieu-hanh"]]],
  ["Sau giải", [["res", "Xác minh kết quả", "/ket-qua"], ["disp", "Khiếu nại", "/khieu-nai"], ["stat", "Thống kê", "/thong-ke"]]],
];

const LAST = "sprinthub.org-race";
export const rememberRace = (id: string) => {
  try { window.localStorage.setItem(LAST, id); } catch {}
};
export const lastRace = () => {
  try { return window.localStorage.getItem(LAST); } catch { return null; }
};

/**
 * Khung khu quản lý: menu navy bên trái (AdminNav trong thiết kế) và nội dung bên phải.
 * `maGiai` là giải đang quản lý; `active` là mục đang mở ("new" khi đang tạo giải).
 */
export default function AdminShell({ maGiai, active, children }: { maGiai?: string; active: string; children: React.ReactNode }) {
  const s = useSession();
  const router = useRouter();
  const path = usePathname();
  const isOrg = !!s?.user.roles.includes("ORGANIZER");
  const assigned = (s?.assignedRaces ?? []).filter((a) => a.chucDanh === "PTCM");
  const isPtcm = !isOrg && assigned.length > 0;
  const races = useMyRaces(isOrg);
  const ptcmRaces = useQueries({
    queries: (isPtcm ? assigned : []).map((a) => ({
      queryKey: ["public-race", a.maGiai],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<RaceDetail>(`/public/races/${a.maGiai}`, { auth: false, signal }),
    })),
  });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (s === null) router.replace(`/dang-nhap?next=${encodeURIComponent(path)}`);
  }, [s, router, path]);
  useEffect(() => {
    if (maGiai) rememberRace(maGiai);
  }, [maGiai]);

  if (s === undefined) return null;
  if (s && !isOrg && !isPtcm) return <NoAccess />;

  const list = isOrg
    ? races.data?.items ?? []
    : assigned.map((a, i) => ({ maGiai: a.maGiai, tenGiai: ptcmRaces[i]?.data?.tenGiai ?? "Giải được phân công", status: "APPROVED" }));
  const perms = assigned.find((a) => a.maGiai === maGiai)?.quyenChuyenMon ?? [];
  const groups = isOrg ? GROUPS : PTCM_GROUPS.map(([t, items]) => [t, items.filter((i) => i[0] !== "stat" || perms.includes("VIEW_STATS"))] as [string, Item[]]);
  const user = s?.user;
  const initial = user?.hoTen.trim().split(/\s+/).pop()?.slice(0, 1).toUpperCase() ?? "";
  const flat = groups.flatMap((g) => g[1]);
  const cur = active === "new" ? "Tạo giải mới" : flat.find((i) => i[0] === active)?.[1] ?? "Menu";

  return (
    <div className="admin" style={sx("display:flex;flex-wrap:wrap;min-height:100vh;background:#F8FAFC;color:#0F1A36;font-size:15px;line-height:1.5;font-variant-numeric:tabular-nums")}>
      <div style={sx("flex:1 1 264px;background:#0F1A36")}>
        <nav aria-label="Trang quản lý" style={sx("box-sizing:border-box;min-height:100%;background:#0F1A36;color:#fff;font-size:15px;line-height:1.4;padding:16px 12px 24px")}>
          <Link href="/" aria-label="Sprinthub, về trang chủ" style={sx("display:inline-flex;align-items:center;gap:10px;min-height:44px;color:#fff;text-decoration:none")}>
            <span aria-hidden="true" style={sx("width:16px;height:26px;background:repeating-linear-gradient(-45deg,#FF5A1F 0 4px,transparent 4px 8px)")} />
            <span style={sx("font-family:var(--font-display),'Barlow Condensed',system-ui,sans-serif;font-style:italic;font-weight:900;font-size:24px;line-height:1.1;text-transform:uppercase")}>Sprinthub</span>
          </Link>
          <div style={sx("display:flex;align-items:center;gap:8px;margin-top:10px;padding:8px 0 10px;border-bottom:1px solid #2A3A63")}>
            <span aria-hidden="true" style={sx("flex:none;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;background:#2F3F6B;border:2px solid #FF5A1F;border-radius:50%;font-weight:700;box-sizing:border-box")}>{initial}</span>
            <span style={sx("flex:1 1 auto;min-width:0;font-size:14px;line-height:1.3")}>
              <span style={sx("display:block;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis")}>{user?.hoTen}</span>
              <span style={sx("display:block;color:#C3CDE0;font-size:13px")}>{isOrg ? "Organizer" : "Phụ trách chuyên môn"}</span>
            </span>
            <NotifBell dark align="left" />
          </div>

          <label htmlFor="chon-giai" style={sx("display:block;margin-top:18px;font-size:13px;color:#C3CDE0")}>Giải đang quản lý</label>
          <select
            id="chon-giai"
            value={active === "new" ? "__new" : maGiai ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "__new") router.push("/quan-ly/tao-giai");
              else if (v) {
                const sub = flat.find((i) => i[0] === active)?.[2] ?? "";
                router.push(`/quan-ly/giai/${v}${sub}`);
              }
            }}
            style={sx("box-sizing:border-box;width:100%;min-height:44px;margin-top:4px;padding:0 8px;background:#17264D;color:#fff;border:1px solid #6E7C9A;border-radius:0;font:inherit;font-size:14px;font-weight:600")}
          >
            {!maGiai && active !== "new" && <option value="">Chọn giải</option>}
            {list.map((r) => (
              <option key={r.maGiai} value={r.maGiai}>{r.tenGiai}{r.status === "DRAFT" ? " (bản nháp)" : ""}</option>
            ))}
            {isOrg && <option value="__new">+ Tạo giải mới</option>}
          </select>

          <button className="show-sm" type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={sx("display:none;box-sizing:border-box;width:100%;min-height:44px;margin-top:8px;padding:0 12px;align-items:center;justify-content:space-between;background:#FF5A1F;color:#0F1A36;border:none;border-radius:0;font-weight:800;cursor:pointer;font-family:var(--font-display),'Barlow Condensed',system-ui,sans-serif;font-size:16px;text-transform:uppercase;letter-spacing:.04em")}>
            {cur}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 6l5 5 5-5" /></svg>
          </button>
          <div className={open ? "" : "hide-sm"}>
            {maGiai &&
              groups.map(([title, items]) => (
                <div key={title} style={sx("margin-top:20px")}>
                  <div style={sx("font-size:12px;font-weight:700;color:#FF8A66;padding:0 10px 4px")}>{title}</div>
                  <div style={sx("display:flex;flex-wrap:wrap;gap:4px")}>
                    {items.map(([key, label, sub]) => {
                      const on = key === active;
                      return (
                        <Link key={key} href={`/quan-ly/giai/${maGiai}${sub}`} onClick={() => setOpen(false)} aria-label={label} aria-current={on ? "page" : undefined}
                          style={sx(`flex:1 1 170px;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;padding:0 12px;background:${on ? "#FF5A1F" : "transparent"};color:${on ? "#0F1A36" : "#fff"};font-weight:${on ? 700 : 500};text-decoration:none;border-radius:0`)}>
                          <span>{label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            <div style={sx("margin-top:28px;padding-top:12px;border-top:1px solid #2A3A63;display:flex;flex-direction:column;gap:2px")}>
              <Link href="/" style={sx("display:flex;align-items:center;min-height:40px;padding:0 12px;color:#C3CDE0;text-decoration:none;font-size:14px")}>← Về trang công khai</Link>
              <button type="button" onClick={async () => { await logout(); router.push("/"); }} style={sx("display:flex;align-items:center;min-height:40px;padding:0 12px;background:none;border:none;color:#C3CDE0;font:inherit;font-size:14px;cursor:pointer;text-align:left")}>Đăng xuất</button>
            </div>
          </div>
        </nav>
      </div>
      <main key={path} className="page-in" style={sx("flex:999 1 560px;min-width:0;padding:clamp(20px,3vw,40px) clamp(16px,3.2vw,48px) 64px")}>
        {isPtcm && maGiai && !assigned.some((a) => a.maGiai === maGiai) ? (
          <div style={sx("max-width:60ch")}>
            <h1 style={H1}>Không có quyền</h1>
            <p style={sx("margin:8px 0 0;color:#3A4663")}>Bạn không được phân công ở giải này. Chọn giải được phân công ở menu bên trái.</p>
          </div>
        ) : isPtcm && !["home", "ops", "res", "disp", "stat"].includes(active) ? (
          <div style={sx("max-width:60ch")}>
            <h1 style={H1}>Chỉ Organizer</h1>
            <p style={sx("margin:8px 0 0;color:#3A4663")}>Mục này dành cho Ban tổ chức. Với vai trò Phụ trách chuyên môn, bạn dùng các mục ở menu bên trái.</p>
          </div>
        ) : children}
      </main>
    </div>
  );
}

function NoAccess() {
  return (
    <main style={sx("max-width:560px;margin:0 auto;padding:80px 24px;text-align:center")}>
      <h1 style={sx("margin:0;font-size:26px;font-weight:800")}>Bạn chưa có quyền Ban tổ chức</h1>
      <p style={sx("margin:8px 0 20px;color:#3A4663")}>Khu quản lý dành cho Organizer và Phụ trách chuyên môn được phân công. Nếu bạn vừa nhận lời mời, bấm Cập nhật phân công.</p>
      <div style={sx("margin-bottom:16px")}><RefreshAssignments /></div>
      <Link href="/" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 20px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none")}>Về trang chủ</Link>
    </main>
  );
}

/* Kiểu dùng chung trong khu quản lý (chép từ thiết kế). */
export const H1 = sx("margin:0;text-wrap:balance;font-size:26px;font-weight:800;line-height:1.3");
export const H2 = sx("margin:0 0 8px;font-size:20px;font-weight:800;line-height:1.3");
export const lbl = sx("display:block;font-weight:600;font-size:14px;margin-bottom:6px");
export const inp = (bad?: boolean) => sx(`width:100%;height:44px;padding:0 12px;background:#fff;border:1px solid ${bad ? "#A8340A" : "#8391A8"};border-radius:0;font:inherit`);
export const area = (bad?: boolean) => sx(`width:100%;padding:10px 12px;background:#fff;border:1px solid ${bad ? "#A8340A" : "#8391A8"};border-radius:0;font:inherit;resize:vertical`);
export const btnO = sx("display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;background:#FF5A1F;color:#0F1A36;border:none;border-radius:0;font-weight:800;text-decoration:none;cursor:pointer");
export const btnN = sx("display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;background:#0F1A36;color:#fff;border:none;border-radius:0;font-weight:700;text-decoration:none;cursor:pointer");
export const btnL = sx("display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;background:#fff;color:#0F1A36;border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;text-decoration:none;cursor:pointer");
export const btnD = sx("display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;background:#fff;color:#A8340A;border:1.5px solid #A8340A;border-radius:0;font:inherit;font-weight:700;cursor:pointer");
export const tag = (bg: string, fg: string) => sx(`display:inline-block;padding:3px 8px;background:${bg};color:${fg};font-size:12px;font-weight:800;border-radius:0;white-space:nowrap`);
