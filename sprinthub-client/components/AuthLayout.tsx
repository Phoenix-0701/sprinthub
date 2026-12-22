"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { dateParts, fmtDayMonth } from "@/lib/format";
import { feeText, regPhase, usePublicRaces } from "@/lib/races";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";
import { HeroScene, SKY } from "./Scenery";

/** Bố cục hai cột của các trang tài khoản: form bên trái, cột navy bên phải. */
export function AuthLayout({ children, aside, width = 420 }: { children: React.ReactNode; aside: React.ReactNode; width?: number }) {
  return (
    <div style={sx("min-height:100vh;display:flex;flex-direction:column;background:#F8FAFC;color:#0F1A36")}>
      <SiteHeader hideSearch />
      <div className="split">
        <main id="noi-dung" tabIndex={-1} style={sx("display:flex;justify-content:center;padding:clamp(32px,5vw,72px) clamp(16px,4vw,64px)")}>
          <div className="fade-up" style={sx(`width:100%;max-width:${width}px`)}>{children}</div>
        </main>
        <aside style={sx(`position:relative;overflow:hidden;background:${SKY};color:#0F1A36;padding:clamp(32px,5vw,64px) clamp(16px,4vw,64px) 220px`)}>
          <div style={sx("position:relative;z-index:1;max-width:480px")}>{aside}</div>
          <div style={sx("position:absolute;left:0;right:0;bottom:0;height:200px")}><HeroScene /></div>
        </aside>
      </div>
      <SiteFooter />
    </div>
  );
}

/** Cột phải trang đăng nhập: các giải sắp tới đặt theo tỉ lệ ngày, và ô theo dõi BIB. */
export function UpcomingAside() {
  const { t } = useT();
  const router = useRouter();
  const soon = usePublicRaces({ status: "APPROVED" });
  const [bib, setBib] = useState("");
  const races = (soon.data?.items ?? []).filter((r) => r.thoiGianToChuc).slice(0, 6);
  const T0 = races.length ? new Date(races[0].thoiGianToChuc!).getTime() : 0;
  // 7px mỗi ngày như thiết kế; giới hạn chiều cao khi mùa giải dài.
  const spanDays = races.length ? (new Date(races[races.length - 1].thoiGianToChuc!).getTime() - T0) / 864e5 : 0;
  const scale = spanDays > 0 ? Math.min(7, 420 / spanDays) : 7;
  const ys: number[] = [];
  races.forEach((r) => {
    let y = Math.round(((new Date(r.thoiGianToChuc!).getTime() - T0) / 864e5) * scale);
    if (ys.length && y - ys[ys.length - 1] < 52) y = ys[ys.length - 1] + 52;
    ys.push(y);
  });
  return (
    <>
      <h2 style={sx("margin:0;font-size:20px;font-weight:800;line-height:1.3")}>{t("Giải sắp diễn ra")}</h2>
      <p style={sx("margin:4px 0 0;color:#3B2416;font-size:14px")}>{t("Mỗi cột mốc là một giải, đặt theo tỉ lệ ngày chạy.")}</p>
      {soon.isSuccess && !races.length && <p style={sx("margin:16px 0 0;color:#3B2416")}>{t("Chưa có giải nào sắp diễn ra.")}</p>}
      <ol style={sx(`list-style:none;margin:24px 0 0;padding:0;position:relative;height:${races.length ? ys[ys.length - 1] + 52 : 0}px`)}>
        {races.length > 0 && <span aria-hidden="true" style={sx("position:absolute;left:26px;top:10px;bottom:10px;width:4px;background:#0F1A36")} />}
        {races.map((r, i) => (
          <li key={r.maGiai} className="fade-up" style={sx(`position:absolute;left:0;right:0;top:${ys[i]}px;display:flex;align-items:flex-start;gap:16px;animation-delay:${i * 0.07}s`)}>
            <span aria-hidden="true" style={sx("flex:none;display:inline-block;width:56px;background:#fff;color:#0F1A36;border-radius:6px 6px 2px 2px;overflow:hidden;text-align:center")}>
              <span style={sx(`display:block;height:8px;background:${regPhase(r) === "open" ? "#FF5A1F" : "#8391A8"}`)} />
              <span style={sx("display:block;padding:1px 0 3px;font-weight:900;font-size:18px;line-height:1.2")}>{dateParts(r.thoiGianToChuc!).day}</span>
            </span>
            <span style={sx("min-width:0;padding-top:2px")}>
              <Link href={`/giai/${r.maGiai}`} style={sx("display:block;color:#0F1A36;font-weight:800;line-height:1.3;text-decoration:none")}>{r.tenGiai}</Link>
              <span style={sx("display:block;font-size:13px;color:#3B2416")}>{t("Tháng {m}", { m: dateParts(r.thoiGianToChuc!).month })}, {r.diaDiem}</span>
            </span>
          </li>
        ))}
      </ol>
      <section aria-labelledby="theo-doi" style={sx("margin-top:28px;padding:20px;background:#00A896;color:#0F1A36;border-radius:6px")}>
        <h2 id="theo-doi" style={sx("margin:0;font-size:17px;font-weight:800")}>{t("Theo dõi một VĐV")}</h2>
        <p style={sx("margin:2px 0 12px;font-size:14px;font-weight:500")}>{t("Không cần tài khoản.")}</p>
        <form onSubmit={(e) => { e.preventDefault(); router.push(`/tra-cuu${bib ? `?bib=${bib}` : ""}`); }} style={sx("display:flex;gap:8px")}>
          <label htmlFor="bib-nhanh" className="sr-only">{t("Số BIB")}</label>
          <input id="bib-nhanh" inputMode="numeric" autoComplete="off" value={bib} onChange={(e) => setBib(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 10))} placeholder={t("Ví dụ 1024")} style={sx("flex:1 1 auto;min-width:0;height:48px;padding:0 14px;background:#fff;color:#0F1A36;border:none;border-radius:6px;font-weight:700")} />
          <button type="submit" style={sx("display:inline-flex;align-items:center;min-height:48px;padding:0 18px;background:#0F1A36;color:#fff;font-weight:700;border:none;border-radius:6px;cursor:pointer")}>{t("Xem")}</button>
        </form>
      </section>
    </>
  );
}

const JOURNEY = [
  ["Đăng ký và thanh toán", "Chọn giải, cự ly, chuyển khoản lệ phí cho ban tổ chức."],
  ["Nhận BIB và QR", "Ban tổ chức duyệt đơn, số BIB hiện trong trang của bạn."],
  ["Nhận race-kit", "Đưa QR ở quầy, nhân viên gán chip vào BIB."],
  ["Chạy", "Chip tự ghi thời gian ở Start, các trạm và Finish."],
  ["Kết quả và chứng nhận", "Xem Gun Time, Chip Time, thứ hạng; tải chứng nhận."],
];

/** Cột phải trang đăng ký: hành trình của VĐV và các giải đang mở đăng ký. */
export function JourneyAside() {
  const { t } = useT();
  const soon = usePublicRaces({ status: "APPROVED" });
  const open = (soon.data?.items ?? []).filter((r) => regPhase(r) === "open").slice(0, 3);
  return (
    <>
      <h2 style={sx("margin:0;font-size:20px;font-weight:800;line-height:1.3")}>{t("Tài khoản sẽ đồng bộ với thông tin đăng ký giải chạy")}</h2>
      <p style={sx("margin:4px 0 0;color:#3B2416;font-size:14px")}>{t("Một tài khoản cho mọi giải: từ lúc đăng ký đến khi tải chứng nhận.")}</p>
      <ol style={sx("list-style:none;margin:24px 0 0;padding:0;position:relative")}>
        <span aria-hidden="true" style={sx("position:absolute;left:26px;top:10px;bottom:30px;width:4px;background:#0F1A36")} />
        {JOURNEY.map((j, i) => (
          <li key={j[0]} className="fade-up" style={sx(`position:relative;display:flex;align-items:flex-start;gap:16px;padding-bottom:22px;animation-delay:${i * 0.07}s`)}>
            <span aria-hidden="true" style={sx("flex:none;display:inline-block;width:56px;background:#fff;color:#0F1A36;border-radius:6px 6px 2px 2px;overflow:hidden;text-align:center")}>
              <span style={sx(`display:block;height:8px;background:${i === 0 ? "#0F1A36" : "#CBD5E1"}`)} />
              <span style={sx("display:block;padding:1px 0 3px;font-weight:900;font-size:18px;line-height:1.2")}>{i + 1}</span>
            </span>
            <span style={sx("min-width:0;padding-top:2px")}>
              <span style={sx("display:block;font-weight:800")}>{t(j[0])}</span>
              <span style={sx("display:block;font-size:14px;color:#3B2416")}>{t(j[1])}</span>
            </span>
          </li>
        ))}
      </ol>
      {open.length > 0 && (
        <>
          <h3 style={sx("margin:12px 0 0;padding-top:20px;border-top:2px solid #0F1A36;font-size:15px;font-weight:800")}>{t("Đang mở đăng ký")}</h3>
          <ul style={sx("list-style:none;margin:8px 0 0;padding:0")}>
            {open.map((r) => (
              <li key={r.maGiai} style={sx("display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid rgba(15,26,54,.3)")}>
                <span>
                  <Link href={`/giai/${r.maGiai}`} style={sx("color:#0F1A36;font-weight:700;text-decoration:none")}>{r.tenGiai}</Link>
                  <span style={sx("display:block;font-size:13px;color:#3B2416")}>{fmtDayMonth(r.thoiGianToChuc)}, {r.diaDiem}</span>
                </span>
                <span style={sx("flex:none;font-size:14px;font-weight:700")}>{feeText(r)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function PwInput({ id, value, onChange, autoComplete, bad }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; bad?: boolean }) {
  const [show, setShow] = useState(false);
  const { t } = useT();
  return (
    <div style={sx("position:relative")}>
      <input id={id} type={show ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} style={sx(`width:100%;height:48px;padding:0 56px 0 14px;background:#fff;border:1px solid ${bad ? "#A8340A" : "#8391A8"};border-radius:6px`)} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? t("Ẩn mật khẩu") : t("Hiện mật khẩu")} style={sx("position:absolute;right:2px;top:2px;height:44px;padding:0 10px;background:none;border:none;font-size:13px;font-weight:600;color:#0F1A36;cursor:pointer")}>{show ? t("Ẩn") : t("Hiện")}</button>
    </div>
  );
}

export function RuleList({ rules, tried }: { rules: { label: string; ok: boolean }[]; tried: boolean }) {
  const { t } = useT();
  return (
    <ul aria-label={t("Yêu cầu mật khẩu")} style={sx("list-style:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:6px 18px;font-size:14px")}>
      {rules.map((r) => (
        <li key={r.label} style={sx(`display:flex;align-items:center;gap:6px;color:${r.ok ? "#00695E" : tried ? "#A8340A" : "#56617A"};font-weight:${r.ok ? 600 : 500};transition:color .2s`)}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={r.ok ? "M2 7l3.5 3.5L12 4" : "M3 7h8"} /></svg>
          {r.label}
        </li>
      ))}
    </ul>
  );
}
