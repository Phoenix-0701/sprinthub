"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ApiError, errorText } from "@/lib/api";
import { coverUrl } from "@/lib/cover";
import { dateParts, fmtNumber } from "@/lib/format";
import { lookOf, type RaceListItem, activeDistances, sortDistances, feeText } from "@/lib/races";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";
import SiteFooter from "./SiteFooter";
import SiteHeader, { type NavKey } from "./SiteHeader";

export function Shell({ active, hideSearch, children }: { active?: NavKey; hideSearch?: boolean; children: React.ReactNode }) {
  // Đổi trang thì phần nội dung hiện dần; header và footer đứng yên.
  const path = usePathname();
  return (
    <div style={sx("min-height:100vh;display:flex;flex-direction:column;background:#F8FAFC;color:#0F1A36")}>
      <SiteHeader active={active} hideSearch={hideSearch} />
      <div key={path} id="noi-dung" tabIndex={-1} className="page-in" style={sx("flex:1 1 auto")}>{children}</div>
      <SiteFooter />
    </div>
  );
}

/** Cột mốc ngày, hình số áo (BIB) của thiết kế. */
export function DatePost({ iso, off, size = "md" }: { iso: string | null; off?: boolean; size?: "md" | "sm" }) {
  const p = iso ? dateParts(iso) : null;
  const { lang } = useT();
  const thisYear = new Date().getFullYear();
  const mon = p ? `${lang === "en" ? new Date(2000, p.month - 1).toLocaleString("en", { month: "short" }).toUpperCase() : `TH ${p.month}`}${p.year !== thisYear ? `, ${String(p.year).slice(2)}` : ""}` : "";
  return (
    <span aria-hidden="true" style={sx(`display:inline-block;min-width:${size === "sm" ? 56 : 64}px;background:#fff;border-radius:6px 6px 2px 2px;box-shadow:inset 0 0 0 1.5px #0F1A36;overflow:hidden;text-align:center`)}>
      <span style={sx(`display:block;height:8px;background:${off ? "#8391A8" : "#FF5A1F"}`)} />
      <span style={sx("display:block;padding:3px 8px 0;font-weight:900;font-size:22px;line-height:1.15")}>{p?.day ?? "--"}</span>
      <span style={sx("display:block;padding:0 8px 6px;font-size:11px;font-weight:700;color:#3A4663")}>{mon}</span>
    </span>
  );
}

/** Cột mốc ngày đặt trên ảnh bìa tự vẽ của giải; chỗ hẹp chỉ còn cột mốc ngày. */
export function RaceThumb({ r, off }: { r: RaceListItem; off?: boolean }) {
  return (
    <span className="row-cover">
      <span aria-hidden="true" className="art" style={{ backgroundImage: `url("${coverUrl(r.tenGiai, r.diaDiem)}")` }} />
      <DatePost iso={r.thoiGianToChuc} off={off} />
    </span>
  );
}

/** Một giải dạng hàng: bản RaceCard trong thiết kế. */
export function RaceRow({ r }: { r: RaceListItem }) {
  const v = lookOf(r);
  const { t } = useT();
  const dists = sortDistances(activeDistances(r.cuLy)).map((d) => d.tenCuLy);
  return (
    <div className="rc-wrap fade-up">
      <article className="rc" style={sx("padding:18px 0;border-bottom:1px solid #E2E8F0")}>
        <RaceThumb r={r} off={v.off} />
        <span style={sx("min-width:0")}>
          <Link className="rc-name" href={`/giai/${r.maGiai}`} style={sx("display:block;font-weight:800;font-size:17px;line-height:1.3;color:#0F1A36;text-decoration:none")}>{r.tenGiai}</Link>
          <span style={sx("display:block;color:#3A4663;font-size:14px")}>{[r.diaDiem, v.note].filter(Boolean).join(", ")}</span>
          <span style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-top:8px")}>
            <span style={sx(`padding:2px 8px;background:${v.sBg};color:${v.sFg};font-size:12px;font-weight:800;border-radius:3px`)}>{v.status}</span>
            {r.quyMoDuKien ? <span style={sx("font-size:12px;font-weight:600;color:#3A4663")}>{t("Quy mô {n} VĐV", { n: fmtNumber(r.quyMoDuKien) })}</span> : null}
          </span>
        </span>
        <span className="rc-dist" style={sx("display:flex;flex-wrap:wrap;gap:6px")}>
          {dists.map((d) => (
            <span key={d} style={sx("padding:2px 8px;border:1.5px solid #0F1A36;border-radius:3px;font-size:12px;font-weight:800")}>{d}</span>
          ))}
        </span>
        <span className="rc-cta">
          <span className="rc-fee" style={sx("display:block;margin-bottom:6px;font-size:14px;font-weight:700")}>{feeText(r)}</span>
          <Cta look={v} />
        </span>
      </article>
    </div>
  );
}

export function Cta({ look: v, full }: { look: ReturnType<typeof lookOf>; full?: boolean }) {
  if (v.off || !v.href)
    return (
      <span style={sx(`display:inline-flex;align-items:center;justify-content:center;min-width:120px;${full ? "width:100%;" : ""}min-height:44px;padding:0 16px;background:#EEF2F7;color:#3A4663;font-weight:700;border-radius:6px;white-space:nowrap`)}>{v.cta}</span>
    );
  return (
    <Link href={v.href} style={sx(`display:inline-flex;align-items:center;justify-content:center;min-width:120px;${full ? "width:100%;" : ""}min-height:44px;padding:0 16px;background:${v.cBg};color:${v.cFg};box-shadow:inset 0 0 0 1.5px ${v.cLine};font-weight:800;text-decoration:none;border-radius:6px;white-space:nowrap;transition:filter .15s`)}>
      {v.cta}
    </Link>
  );
}

export function RowSkeleton({ n = 4 }: { n?: number }) {
  const { t } = useT();
  return (
    <div aria-busy="true" aria-label={t("Đang tải")}>
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} style={sx("display:flex;gap:24px;align-items:center;padding:18px 0;border-bottom:1px solid #E2E8F0")}>
          <span className="skeleton" style={sx("width:64px;height:58px")} />
          <span style={sx("flex:1 1 auto;display:flex;flex-direction:column;gap:8px")}>
            <span className="skeleton" style={sx("width:45%;height:18px")} />
            <span className="skeleton" style={sx("width:30%;height:14px")} />
          </span>
          <span className="skeleton hide-sm" style={sx("width:120px;height:44px")} />
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const notFound = error instanceof ApiError && error.status === 404;
  const { t } = useT();
  return (
    <div role="alert" style={sx("padding:40px 16px;border-top:1px solid #E2E8F0;border-bottom:1px solid #E2E8F0;text-align:center")}>
      <div style={sx("font-weight:700;font-size:16px")}>{notFound ? t("Không tìm thấy") : t("Chưa tải được dữ liệu")}</div>
      <p style={sx("margin:4px 0 0;color:#3A4663")}>{errorText(error)}</p>
      {onRetry && !notFound && (
        <button type="button" onClick={onRetry} style={sx("min-height:44px;margin-top:12px;padding:0 18px;background:#0F1A36;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer")}>{t("Thử lại")}</button>
      )}
    </div>
  );
}

export function Notice({ tone = "error", children }: { tone?: "error" | "ok" | "info" | "warn"; children: React.ReactNode }) {
  const c = { error: ["#FFE9E1", "#A8340A"], ok: ["#D6F5F0", "#00695E"], info: ["#E2EAFB", "#123F8C"], warn: ["#FCEFC9", "#7A4E00"] }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className="fade-up" style={sx(`margin:0 0 12px;padding:8px 12px;background:${c[0]};color:${c[1]};border-radius:6px;font-weight:600;text-wrap:pretty`)}>
      {children}
    </div>
  );
}

export const labelStyle = sx("display:block;font-weight:600;font-size:14px;margin-bottom:6px");
export const inputStyle = (bad?: boolean) =>
  sx(`width:100%;height:48px;padding:0 14px;background:#fff;border:1px solid ${bad ? "#A8340A" : "#8391A8"};border-radius:6px`);
export const fieldErr = sx("margin:4px 0 0;color:#A8340A;font-size:14px;font-weight:600");
export const btnPrimary = sx("width:100%;min-height:52px;background:#FF5A1F;color:#0F1A36;border:none;border-radius:6px;font-weight:800;font-size:15px;cursor:pointer");
export const btnNavy = sx("width:100%;min-height:48px;background:#0F1A36;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer");
export const linkBtn = sx("min-height:44px;padding:0;background:none;border:none;font-weight:600;color:#0F1A36;text-decoration:underline;cursor:pointer");
