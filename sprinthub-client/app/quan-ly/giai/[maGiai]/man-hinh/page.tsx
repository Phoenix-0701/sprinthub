"use client";

import { QRCodeSVG } from "qrcode.react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorState } from "@/components/ui";
import { fmtDuration, fmtKm, fmtNumber } from "@/lib/format";
import { clock, useAccess, useDashboard, useOpsRace, useServerClock, type DashDistance } from "@/lib/ops";
import type { Distance } from "@/lib/races";
import { useBoard } from "@/lib/results";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

/**
 * Bảng trực tiếp chiếu lên màn hình lớn ở khu vực về đích: đồng hồ từng cự ly, số VĐV qua mỗi trạm,
 * ba người dẫn đầu khi đã công bố, và mã QR để khán giả tra BIB. Dùng API-56 và API-90 có sẵn.
 */
export default function BigScreen() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const { t } = useT();
  const path = usePathname();
  const router = useRouter();
  const acc = useAccess(maGiai);
  const allowed = !!acc?.role;
  const dash = useDashboard(maGiai, allowed);
  const race = useOpsRace(maGiai, acc?.role);
  const now = useServerClock(dash.data?.serverTime);
  const [origin, setOrigin] = useState("");
  const [full, setFull] = useState(false);

  useEffect(() => {
    if (acc && !acc.role) router.replace(`/dang-nhap?next=${encodeURIComponent(path)}`);
  }, [acc, router, path]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- địa chỉ trang chỉ có ở trình duyệt
    setOrigin(window.location.origin);
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  // Giữ màn hình không tắt trong lúc chiếu.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    const keep = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        lock = await navigator.wakeLock?.request("screen");
      } catch {}
    };
    keep();
    document.addEventListener("visibilitychange", keep);
    return () => {
      document.removeEventListener("visibilitychange", keep);
      lock?.release().catch(() => {});
    };
  }, []);

  const list = (dash.data?.cuLy ?? []).filter((d) => !d.canceledAt);
  const info = new Map((race.data?.cuLy ?? []).map((d) => [d.maCuLy, d]));
  const btn = sx("display:inline-flex;align-items:center;min-height:44px;padding:0 16px;background:transparent;color:#fff;border:1.5px solid #6E7C9A;font-weight:700;text-decoration:none;cursor:pointer");
  return (
    <main className="big" style={sx("min-height:100vh;display:flex;flex-direction:column;background:#0F1A36;color:#fff")}>
      <header style={sx("display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 32px;padding:20px clamp(16px,3vw,48px) 16px;border-bottom:6px solid #FF5A1F")}>
        <h1 style={sx("margin:0")}>{race.data?.tenGiai ?? t("Bảng trực tiếp")}</h1>
        <div style={sx("display:flex;align-items:center;gap:12px")}>
          {!full && (
            <>
              <button type="button" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})} style={btn}>{t("Toàn màn hình")}</button>
              <Link href={`/quan-ly/giai/${maGiai}/dieu-hanh`} style={btn}>{t("Về trang điều hành")}</Link>
            </>
          )}
          <span aria-label={t("Giờ hiện tại")} className="big-time">{dash.data ? clock(new Date(now).toISOString()) : ""}</span>
        </div>
      </header>

      <div className="big-body">
        <div style={sx("min-width:0;display:flex;flex-direction:column")}>
          {dash.isError && <div style={sx("margin:24px;background:#fff;color:#0F1A36")}><ErrorState error={dash.error} onRetry={() => dash.refetch()} /></div>}
          {dash.isSuccess && !list.length && <p style={sx("margin:auto;font-size:28px")}>{t("Giải chưa có cự ly.")}</p>}
          {list.map((d) => <Lane key={d.maCuLy} d={d} info={info.get(d.maCuLy)} now={now} />)}
        </div>
        <aside className="big-side">
          <div style={sx("background:#fff;padding:14px;line-height:0")}>
            {origin && <QRCodeSVG value={`${origin}/tra-cuu?giai=${maGiai}`} size={256} level="M" fgColor="#0F1A36" style={{ width: "100%", height: "auto" }} />}
          </div>
          <p style={sx("margin:14px 0 0;font-weight:800;font-size:26px;line-height:1.15")}>{t("Quét để theo dõi một VĐV")}</p>
          <p style={sx("margin:6px 0 0;color:#C3CDE0;font-size:18px")}>{t("Chọn giải, gõ số BIB. Không cần đăng nhập.")}</p>
        </aside>
      </div>
    </main>
  );
}

function Lane({ d, info, now }: { d: DashDistance; info?: Distance; now: number }) {
  const { t } = useT();
  const guns = d.waves.map((w) => w.gunStartTime).filter(Boolean).sort() as string[];
  const next = d.waves.filter((w) => !w.gunStartTime && w.gioDuKien).map((w) => w.gioDuKien!).sort()[0];
  const end = d.closedAt ? new Date(d.closedAt).getTime() : now;
  const elapsed = guns.length ? (end - new Date(guns[0]).getTime()) / 1000 : null;
  const km = new Map((info?.tram ?? []).map((c) => [c.id, c]));
  const stops = d.tram.map((s) => ({ ...s, km: Number(km.get(s.maTram)?.cumulativeDistanceKm ?? 0), type: km.get(s.maTram)?.checkpointType })).sort((a, b) => a.km - b.km);
  const L = Number(info?.chieuDaiKm) || stops[stops.length - 1]?.km || 1;
  const started = stops.find((s) => s.type === "START")?.soVDVQuaTram ?? 0;
  const finished = stops.find((s) => s.type === "FINISH")?.soVDVQuaTram ?? 0;
  const state = d.closedAt ? t("Đã kết thúc") : guns.length ? t("Đang chạy") : next ? t("Xuất phát lúc {time}", { time: clock(next).slice(0, 5) }) : t("Chờ xuất phát");
  return (
    <section aria-label={d.tenCuLy} className="big-lane">
      <div style={sx("display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 28px")}>
        <h2 className="big-dist">{d.tenCuLy}</h2>
        <span className="big-clock" style={sx(`color:${guns.length && !d.closedAt ? "#fff" : "#8FA0C4"}`)}>{elapsed === null ? "--:--:--" : fmtDuration(elapsed)}</span>
        <span style={sx("display:inline-flex;align-items:center;gap:10px;font-size:22px;font-weight:600;color:#C3CDE0")}>
          {guns.length > 0 && !d.closedAt && <span className="blink" aria-hidden="true" style={sx("width:12px;height:12px;border-radius:50%;background:#FF5A1F")} />}
          {state}
        </span>
        <span style={sx("margin-left:auto;font-size:22px;font-weight:600;color:#C3CDE0")}>
          {t("Về đích")} <strong className="big-fin">{fmtNumber(finished)}</strong> / {fmtNumber(started)}
        </span>
      </div>
      <ol className="big-road">
        <li aria-hidden="true" className="big-line" />
        {stops.map((s) => (
          <li key={s.maTram} style={{ position: "absolute", left: `calc(70px + (100% - 140px) * ${(s.km / L).toFixed(4)})`, top: 0, transform: "translateX(-50%)", width: 160, textAlign: "center" }}>
            <span className="big-count" style={sx(`background:${s.type === "FINISH" ? "#FF5A1F" : "#fff"}`)}>{fmtNumber(s.soVDVQuaTram)}</span>
            <span aria-hidden="true" style={sx("display:block;width:3px;height:16px;margin:0 auto;background:#fff")} />
            <span style={sx("display:block;margin-top:26px;font-size:18px;line-height:1.2;font-weight:700")}>{s.tenTram}</span>
            <span style={sx("display:block;color:#C3CDE0;font-size:16px")}>{fmtKm(s.km)}</span>
          </li>
        ))}
      </ol>
      {d.closedAt && <Podium maCuLy={d.maCuLy} />}
    </section>
  );
}

/** Ba người dẫn đầu nam và nữ, chỉ hiện sau khi ban tổ chức công bố. */
function Podium({ maCuLy }: { maCuLy: string }) {
  const { t } = useT();
  const men = useBoard(maCuLy, { rankingType: "OVERALL_GUN", gioiTinh: "MALE", page: 1, limit: 3 });
  const women = useBoard(maCuLy, { rankingType: "OVERALL_GUN", gioiTinh: "FEMALE", page: 1, limit: 3 });
  const groups = ([["Nam", men], ["Nữ", women]] as const).map(([k, q]) => [k, (q.data?.version ? q.data.items : []).filter((x) => (x.hang ?? x.hangGioiTinh) !== null)] as const).filter(([, l]) => l.length);
  if (!groups.length) return null;
  return (
    <div style={sx("display:flex;flex-wrap:wrap;gap:8px 48px;margin-top:8px;font-size:20px")}>
      {groups.map(([k, l]) => (
        <ol key={k} style={sx("list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:4px 24px")}>
          <li style={sx("color:#FF8A66;font-weight:800")}>{t(k)}</li>
          {l.map((x) => <li key={x.soBIB}><strong>{x.hang ?? x.hangGioiTinh}.</strong> {x.hoTen} <span style={sx("color:#C3CDE0")}>{fmtDuration(x.gunTimeRoundedSec)}</span></li>)}
        </ol>
      ))}
    </div>
  );
}
