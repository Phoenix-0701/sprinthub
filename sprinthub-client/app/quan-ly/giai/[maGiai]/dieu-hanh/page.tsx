"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import AdminShell, { H1, H2, area, btnD, btnL, btnN, btnO, inp, lbl, tag } from "@/components/AdminShell";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { fmtNumber } from "@/lib/format";
import { clock, isoToLocal, localToIso, useAccess, useDashboard, useOpsRace, type DashDistance, type Station } from "@/lib/ops";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

const WAVE_LOOK: Record<string, [string, string, string]> = {
  WAITING: ["CHỜ XUẤT PHÁT", "#FF5A1F", "#0F1A36"], RUNNING: ["ĐANG CHẠY", "#00A896", "#0F1A36"], CLOSED: ["ĐÃ KẾT THÚC", "#EEF2F7", "#3A4663"], CANCELED: ["ĐÃ HỦY", "#FFE9E1", "#A8340A"],
};

export default function Page() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const acc = useAccess(maGiai);
  return (
    <AdminShell maGiai={maGiai} active="ops">
      {acc?.role && <Ops maGiai={maGiai} org={acc.role === "org"} />}
    </AdminShell>
  );
}

/** Đồng hồ máy chủ chạy từng giây (lệch so với máy này được bù). */
function useServerClock(serverTime?: string) {
  const [now, setNow] = useState(() => Date.now());
  const off = useRef(0);
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (serverTime && serverTime !== seen.current) {
      seen.current = serverTime;
      off.current = new Date(serverTime).getTime() - Date.now();
    }
  }, [serverTime]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + off.current), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function Ops({ maGiai, org }: { maGiai: string; org: boolean }) {
  const { t } = useT();
  const dash = useDashboard(maGiai);
  const race = useOpsRace(maGiai, org ? "org" : "ptcm");
  const now = useServerClock(dash.data?.serverTime);
  const [tab, setTab] = useState(0);
  if (dash.isPending) return <RowSkeleton n={4} />;
  if (dash.isError) return <ErrorState error={dash.error} onRetry={() => dash.refetch()} />;
  const list = dash.data.cuLy.filter((d) => !d.canceledAt || true);
  const d = list[Math.min(tab, list.length - 1)];
  const down = list.flatMap((x) => x.closedAt || x.canceledAt ? [] : x.tram.filter((s) => !s.isReady).map((s) => t("{tram} cự ly {culy}", { tram: s.tenTram ?? t("Trạm"), culy: x.tenCuLy })));
  return (
    <>
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px 24px")}>
        <div>
          <h1 style={H1}>{t("Điều hành ngày chạy")}</h1>
          <p style={sx("margin:4px 0 0;color:#56617A")}>{race.data?.tenGiai} · {t("tự cập nhật mỗi 5 giây")}</p>
        </div>
        <div style={sx("text-align:right")}>
          <div style={sx("font-size:13px;color:#56617A")}>{t("Giờ máy chủ")}</div>
          <div aria-live="off" style={sx("font-size:32px;font-weight:900;font-variant-numeric:tabular-nums;line-height:1.1")}>{clock(new Date(now).toISOString())}</div>
        </div>
      </div>
      {down.length > 0 && (
        <div style={sx("margin-top:14px")}>
          <Notice tone="warn">{t("{n} trạm chưa sẵn sàng: {ds}. Bắn súng sẽ bị chặn tới khi trạm gửi nhịp tim và đồng hồ khớp.", { n: down.length, ds: down.slice(0, 4).join(", ") + (down.length > 4 ? "…" : "") })}</Notice>
        </div>
      )}
      {!org && <p style={sx("margin:12px 0 0;color:#56617A;font-size:14px")}>{t("Bạn đang xem với quyền Phụ trách chuyên môn. Bắn súng, chỉnh giờ súng và đóng cự ly do Ban tổ chức thực hiện.")}</p>}
      {list.length === 0 && <p style={sx("margin:20px 0;color:#56617A")}>{t("Giải chưa có cự ly.")}</p>}
      {list.length > 0 && (
        <>
          <div role="tablist" aria-label={t("Cự ly")} style={sx("display:flex;flex-wrap:wrap;gap:6px;margin-top:20px")}>
            {list.map((x, i) => {
              const on = x === d;
              const st = x.canceledAt ? "HỦY" : x.closedAt ? "ĐÃ ĐÓNG" : x.waves.some((w) => w.status === "RUNNING") ? "ĐANG CHẠY" : "CHỜ";
              return (
                <button key={x.maCuLy} role="tab" type="button" aria-selected={on} onClick={() => setTab(i)}
                  style={sx(`display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer`)}>
                  {x.tenCuLy}<span style={sx("font-size:12px;font-weight:600;opacity:.8")}>{t(st)}</span>
                </button>
              );
            })}
          </div>
          <Distance key={d.maCuLy} maGiai={maGiai} d={d} org={org} now={now} />
        </>
      )}
    </>
  );
}

function useBusy(maGiai: string) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  async function run(fn: () => Promise<unknown>, done: string | ((r: unknown) => string)) {
    setBusy(true);
    setErr("");
    setOk("");
    try {
      const r = await fn();
      setOk(typeof done === "string" ? done : done(r));
      qc.invalidateQueries({ queryKey: ["ops-dash", maGiai] });
      qc.invalidateQueries({ queryKey: ["boards"] });
      qc.invalidateQueries({ queryKey: ["anoms"] });
      return true;
    } catch (e) {
      setErr(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, err, ok, run, setErr };
}

const since = (iso: string | null, now: number) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
};

function Distance({ maGiai, d, org, now }: { maGiai: string; d: DashDistance; org: boolean; now: number }) {
  const { t } = useT();
  const b = useBusy(maGiai);
  const [mode, setMode] = useState<"" | "close" | "cancel">("");
  const [why, setWhy] = useState("");
  const waiting = d.waves.filter((w) => w.status === "WAITING");
  const started = d.waves.some((w) => w.gunStartTime);
  const done = !!d.closedAt || !!d.canceledAt;
  return (
    <div style={sx("margin-top:16px")}>
      {d.canceledAt && <Notice tone="warn">{t("Cự ly đã hủy lúc {gio}.", { gio: clock(d.canceledAt) })}</Notice>}
      {d.closedAt && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:12px 16px;background:#D6F5F0;color:#00695E;font-weight:600")}>
          {t("Đã đóng cự ly lúc {gio}. Hệ thống đề xuất DNS, DNF để xác nhận.", { gio: clock(d.closedAt) })}
          <Link href={`/quan-ly/giai/${maGiai}/ket-qua?culy=${d.maCuLy}`} style={{ ...btnN, minHeight: 40 }}>{t("Sang xác minh kết quả")} →</Link>
        </div>
      )}
      <h2 style={{ ...H2, marginTop: 18 }}>{t("Xuất phát")}</h2>
      <div style={sx("display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:12px")}>
        {d.waves.map((w) => <WaveCard key={w.maWave} maGiai={maGiai} d={d} w={w} org={org} now={now} />)}
      </div>
      {d.waves.length === 0 && <p style={sx("color:#56617A")}>{t("Cự ly chưa có wave.")}</p>}

      <h2 style={{ ...H2, marginTop: 28 }}>{t("Các trạm")}</h2>
      <Stations maGiai={maGiai} d={d} org={org} now={now} />

      {org && !done && (
        <div style={sx("margin-top:28px;padding:16px 18px;background:#fff;border:1px solid #CBD5E1")}>
          <h2 style={{ ...H2, fontSize: 18 }}>{t("Kết thúc cự ly")}</h2>
          {mode === "" && (
            <>
              <p style={sx("margin:0 0 12px;color:#3A4663")}>
                {t(started ? "Khi VĐV cuối cùng về đích hoặc hết COT, đóng cự ly để hệ thống tính kết quả tạm thời và đề xuất DNS, DNF." : "Cự ly chưa xuất phát. Nếu không tổ chức được, có thể hủy cả cự ly; VĐV được thông báo và hoàn tiền.")}
                {waiting.length > 0 && started ? ` ${t("Còn {n} wave chờ: bắn súng hoặc hủy wave đó trước.", { n: waiting.length })}` : ""}
              </p>
              <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
                {started && <button type="button" onClick={() => setMode("close")} style={btnO}>{t("Đóng cự ly {ten}", { ten: d.tenCuLy })}</button>}
                {!started && <button type="button" onClick={() => setMode("cancel")} style={btnD}>{t("Hủy cự ly chưa xuất phát")}</button>}
              </div>
            </>
          )}
          {mode === "close" && (
            <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:center")}>
              <span style={sx("font-weight:600")}>{t("Đóng cự ly {ten}? Lượt đọc đến sau vẫn được nhận nhưng cần đối soát lại.", { ten: d.tenCuLy })}</span>
              <button type="button" disabled={b.busy} onClick={async () => { if (await b.run(() => api(`/operator/distances/${d.maCuLy}/close`, { method: "POST", body: { action: "CLOSE" } }), t("Đã đóng cự ly."))) setMode(""); }} style={btnO}>{t(b.busy ? "Đang đóng…" : "Xác nhận đóng")}</button>
              <button type="button" onClick={() => setMode("")} style={btnL}>{t("Thôi")}</button>
            </div>
          )}
          {mode === "cancel" && (
            <div>
              <label data-req htmlFor="ly-do-huy-cl" style={lbl}>{t("Lý do hủy cự ly (gửi kèm thông báo cho VĐV)")}</label>
              <textarea id="ly-do-huy-cl" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} style={area()} />
              <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:8px")}>
                <button type="button" disabled={b.busy || !why.trim()} onClick={async () => { if (await b.run(() => api(`/operator/distances/${d.maCuLy}/close`, { method: "POST", body: { action: "CANCEL", lyDoHuy: why.trim() } }), t("Đã hủy cự ly."))) setMode(""); }} style={{ ...btnD, background: "#A8340A", color: "#fff", opacity: why.trim() ? 1 : 0.45 }}>{t("Xác nhận hủy cự ly")}</button>
                <button type="button" onClick={() => setMode("")} style={btnL}>{t("Thôi")}</button>
              </div>
            </div>
          )}
          {b.err && <div style={sx("margin-top:10px")}><Notice>{t(b.err)}</Notice></div>}
          {b.ok && <p role="status" style={sx("margin:10px 0 0;color:#00695E;font-weight:700")}>{b.ok}</p>}
        </div>
      )}
    </div>
  );
}

const READY_REASON: Record<string, string> = {
  HEARTBEAT_EXPIRED: "Quá 60 giây không nhận nhịp tim từ trạm",
  CLOCK_OUT_OF_SYNC: "Đồng hồ đầu đọc lệch so với máy chủ",
  DECODER_OFFLINE: "Bộ giải mã mất kết nối",
  DECODER_NOT_RECORDING: "Bộ giải mã chưa ghi",
  ANTENNA_MISSING: "Thiếu ăng-ten",
  READER_MISMATCH: "Đầu đọc không khớp cấu hình trạm",
  STATION_NOT_READY: "Trạm báo chưa sẵn sàng",
};

function WaveCard({ maGiai, d, w, org, now }: { maGiai: string; d: DashDistance; w: DashDistance["waves"][number]; org: boolean; now: number }) {
  const { t } = useT();
  const b = useBusy(maGiai);
  const [mode, setMode] = useState<"" | "fire" | "fix" | "cancel">("");
  const [time, setTime] = useState(isoToLocal(w.gunStartTime));
  const [why, setWhy] = useState("");
  const look = WAVE_LOOK[w.status] ?? [w.status, "#EEF2F7", "#3A4663"];
  const closed = !!d.closedAt;
  return (
    <section aria-label={w.tenWave} style={sx(`background:#fff;border:1px solid #CBD5E1;border-top:4px solid ${look[1]};padding:14px 16px`)}>
      <div style={sx("display:flex;justify-content:space-between;gap:8px;align-items:flex-start")}>
        <div>
          <h3 style={sx("margin:0;font-size:19px;font-weight:800")}>{w.tenWave}</h3>
          <p style={sx("margin:2px 0 0;font-size:14px;color:#56617A")}>{t("Dự kiến {gio}", { gio: clock(w.gioDuKien).slice(0, 5) })}</p>
        </div>
        <span style={tag(look[1], look[2])}>{t(look[0])}</span>
      </div>
      {w.gunStartTime ? (
        <div style={sx("margin-top:10px")}>
          <div style={sx("font-size:13px;color:#56617A")}>Gun Start {clock(w.gunStartTime)}</div>
          {w.status === "RUNNING" && <div style={sx("font-size:28px;font-weight:900;font-variant-numeric:tabular-nums")}>{since(w.gunStartTime, now)}</div>}
        </div>
      ) : (
        <p style={sx("margin:10px 0 0;font-weight:600")}>{t("Chưa bắn súng")}</p>
      )}
      {org && mode === "" && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:12px")}>
          {w.status === "WAITING" && !closed && <button type="button" onClick={() => setMode("fire")} style={btnO}>{t("Bắn súng lệnh")}</button>}
          {w.status === "WAITING" && <button type="button" onClick={() => setMode("cancel")} style={btnD}>{t("Hủy wave")}</button>}
          {w.gunStartTime && !d.closedAt && !d.canceledAt && <button type="button" onClick={() => { setTime(isoToLocal(w.gunStartTime)); setMode("fix"); }} style={btnL}>{t("Chỉnh Gun Start")}</button>}
        </div>
      )}
      {mode === "fire" && (
        <div style={sx("margin-top:12px;padding:12px;background:#FFF4EE")}>
          <p style={sx("margin:0 0 10px;font-weight:600")}>{t("Giờ Gun Start sẽ được ghi và COT bắt đầu tính. Phát súng đầu tiên khóa duyệt đơn toàn giải.")}</p>
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
            <button type="button" disabled={b.busy} onClick={async () => {
              if (await b.run(() => api(`/operator/waves/${w.maWave}/gun-start`, { method: "POST", body: { expectedWaveStatus: "WAITING" }, headers: { "Idempotency-Key": crypto.randomUUID() } }), t("Đã bắn súng."))) setMode("");
            }} style={btnO}>{t(b.busy ? "Đang ghi…" : "Xác nhận bắn súng")}</button>
            <button type="button" onClick={() => setMode("")} style={btnL}>{t("Thôi")}</button>
          </div>
        </div>
      )}
      {mode === "fix" && (
        <div style={sx("margin-top:12px;display:grid;gap:8px")}>
          <div>
            <label data-req htmlFor={`gun-${w.maWave}`} style={lbl}>{t("Gun Start đúng (giờ VN)")}</label>
            <input id={`gun-${w.maWave}`} type="datetime-local" step={1} value={time} onChange={(e) => setTime(e.target.value)} style={inp()} />
          </div>
          <div>
            <label data-req htmlFor={`gunwhy-${w.maWave}`} style={lbl}>{t("Lý do (ghi vào nhật ký)")}</label>
            <input id={`gunwhy-${w.maWave}`} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={t("Ví dụ: bấm muộn 20 giây so với súng thật")} style={inp()} />
          </div>
          <p style={sx("margin:0;font-size:13px;color:#56617A")}>{t("Chip Time không đổi. Gun Time, COT và hạng chung cuộc của wave được tính lại.")}</p>
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
            <button type="button" disabled={b.busy || !why.trim() || !time} onClick={async () => {
              if (await b.run(() => api<{ doiChieuStart?: { canXacMinh: string[] } }>(`/operator/waves/${w.maWave}/adjust-gun-start`, { method: "PUT", body: { gunStartTimeMoi: localToIso(time), lyDoHieuChinh: why.trim() } }),
                (r) => { const n = (r as { doiChieuStart?: { canXacMinh: string[] } }).doiChieuStart?.canXacMinh.length ?? 0; return t("Đã chỉnh Gun Start.") + (n ? ` ${t("{n} lượt START cần xác minh lại.", { n })}` : ""); })) { setMode(""); setWhy(""); }
            }} style={{ ...btnN, opacity: why.trim() ? 1 : 0.45 }}>{t("Lưu")}</button>
            <button type="button" onClick={() => setMode("")} style={btnL}>{t("Đóng")}</button>
          </div>
        </div>
      )}
      {mode === "cancel" && (
        <div style={sx("margin-top:12px")}>
          <label data-req htmlFor={`wcancel-${w.maWave}`} style={lbl}>{t("Lý do hủy wave")}</label>
          <input id={`wcancel-${w.maWave}`} value={why} onChange={(e) => setWhy(e.target.value)} style={inp()} />
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:8px")}>
            <button type="button" disabled={b.busy || !why.trim()} onClick={async () => {
              if (await b.run(() => api<{ soDonAnhHuong?: number }>(`/operator/distances/${d.maCuLy}/close`, { method: "POST", body: { action: "CANCEL_WAVE", maWave: w.maWave, lyDoHuy: why.trim() } }),
                (r) => t("Đã hủy wave. {n} đơn bị ảnh hưởng.", { n: (r as { soDonAnhHuong?: number }).soDonAnhHuong ?? 0 }))) setMode("");
            }} style={{ ...btnD, background: "#A8340A", color: "#fff", opacity: why.trim() ? 1 : 0.45 }}>{t("Xác nhận hủy")}</button>
            <button type="button" onClick={() => setMode("")} style={btnL}>{t("Thôi")}</button>
          </div>
        </div>
      )}
      {b.err && <div style={sx("margin-top:10px")}><Notice>{t(b.err)}</Notice></div>}
      {b.ok && <p role="status" style={sx("margin:10px 0 0;color:#00695E;font-weight:700")}>{b.ok}</p>}
    </section>
  );
}

const SYNC: Record<string, string> = { SYNC_OK: "Đồng hồ khớp", CLOCK_DRIFT_WARNING: "Đồng hồ hơi lệch", CLOCK_OUT_OF_SYNC: "Đồng hồ lệch" };

function Stations({ maGiai, d, org, now }: { maGiai: string; d: DashDistance; org: boolean; now: number }) {
  const { t } = useT();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div style={sx("overflow-x:auto;border-top:1px solid #CBD5E1")}>
      <table style={sx("width:100%;min-width:640px;border-collapse:collapse;font-size:14px")}>
        <thead>
          <tr style={sx("text-align:left;color:#56617A")}>
            <th style={sx("padding:10px 8px;font-weight:600")}>{t("Trạm")}</th>
            <th style={sx("padding:10px 8px;font-weight:600")}>{t("Tình trạng")}</th>
            <th style={sx("padding:10px 8px;font-weight:600;text-align:right")}>{t("VĐV đã qua")}</th>
            <th style={sx("padding:10px 8px;font-weight:600")}>{t("Đầu đọc")}</th>
            {org && <th />}
          </tr>
        </thead>
        <tbody>
          {d.tram.map((s) => <StationRow key={s.maTram} maGiai={maGiai} t={s} org={org} now={now} open={open?.startsWith(s.maTram + ":") ? (open.split(":")[1] as Panel) : null} toggle={(k) => setOpen(open === `${s.maTram}:${k}` ? null : `${s.maTram}:${k}`)} />)}
        </tbody>
      </table>
    </div>
  );
}

type Panel = "import" | "key";
function StationRow({ maGiai, t: tram, org, now, open, toggle }: { maGiai: string; t: Station; org: boolean; now: number; open: Panel | null; toggle: (k: Panel) => void }) {
  const { t } = useT();
  const r = tram.dauDoc[0];
  const alive = r && new Date(r.heartbeatExpiresAt).getTime() > now;
  const state: [string, string, string] = !r ? ["CHƯA KẾT NỐI", "#FFE9E1", "#A8340A"] : !alive ? ["MẤT NHỊP TIM", "#FFE9E1", "#A8340A"] : tram.isReady ? ["SẴN SÀNG", "#D6F5F0", "#00695E"] : ["CHƯA SẴN SÀNG", "#FCEFC9", "#7A4E00"];
  return (
    <>
      <tr style={sx("border-top:1px solid #EEF2F7")}>
        <td style={sx("padding:10px 8px;font-weight:700")}>{tram.tenTram ?? t("Trạm")}{tram.batBuoc ? "" : <span style={sx("font-weight:400;color:#56617A")}> ({t("không bắt buộc")})</span>}</td>
        <td style={sx("padding:10px 8px")}>
          <span style={tag(state[1], state[2])}>{t(state[0])}</span>
          {!tram.allDataSynced && r && <span style={sx("display:block;margin-top:4px;font-size:13px;color:#7A4E00")}>{t("Còn dữ liệu chưa đồng bộ")}</span>}
          {r?.readinessReason && <span style={sx("display:block;margin-top:4px;font-size:13px;color:#56617A")}>{READY_REASON[r.readinessReason] ? t(READY_REASON[r.readinessReason]) : r.readinessReason}</span>}
        </td>
        <td style={sx("padding:10px 8px;text-align:right;font-weight:800;font-size:18px;font-variant-numeric:tabular-nums")}>{fmtNumber(tram.soVDVQuaTram)}</td>
        <td style={sx("padding:10px 8px;color:#3A4663")}>
          {tram.dauDoc.length === 0 ? "–" : tram.dauDoc.map((x) => (
            <span key={x.maDauDoc} style={sx("display:block")}>{x.maDauDoc}: {SYNC[x.syncStatus] ? t(SYNC[x.syncStatus]) : x.syncStatus}{x.clockOffsetMs != null ? ` (${x.clockOffsetMs} ms)` : ""}{x.pendingBufferCount ? `, ${t("{n} lượt đang chờ", { n: x.pendingBufferCount })}` : ""}</span>
          ))}
        </td>
        {org && (
          <td style={sx("padding:6px 8px;text-align:right")}>
            <span style={sx("display:inline-flex;flex-wrap:wrap;gap:6px;justify-content:flex-end")}>
              <button type="button" aria-expanded={open === "key"} onClick={() => toggle("key")} style={{ ...btnL, minHeight: 40, padding: "0 12px", fontSize: 14 }}>{t("Khóa trạm")}</button>
              <button type="button" aria-expanded={open === "import"} onClick={() => toggle("import")} style={{ ...btnL, minHeight: 40, padding: "0 12px", fontSize: 14 }}>{t("Nhập tệp dự phòng")}</button>
            </span>
          </td>
        )}
      </tr>
      {open && (
        <tr>
          <td colSpan={5} style={sx("padding:0 8px 14px")}>
            {open === "import" ? <ImportForm maGiai={maGiai} t={tram} /> : <StationKey maGiai={maGiai} t={tram} />}
          </td>
        </tr>
      )}
    </>
  );
}

type KeyState = { coKhoa: boolean; daThuHoi: boolean; capNhatLuc: string | null; maBridge: string | null };

/** API-92/93/94: cấp, thay, thu hồi khóa X-Station-Api-Key của hộp đọc RFID. */
function StationKey({ maGiai, t: tram }: { maGiai: string; t: Station }) {
  const { t } = useT();
  const b = useBusy(maGiai);
  const st = useQuery({
    queryKey: ["station-key", tram.maTram],
    queryFn: ({ signal }) => api<KeyState>(`/organizer/stations/${tram.maTram}/credential`, { signal }),
  });
  const [why, setWhy] = useState("");
  const [key, setKey] = useState("");
  const [copied, setCopied] = useState(false);
  const active = st.data?.coKhoa;
  async function issue() {
    if (active && !why.trim()) return b.setErr(t("Trạm đang có khóa. Ghi lý do để thay khóa."));
    setKey("");
    setCopied(false);
    await b.run(async () => {
      const r = await api<{ khoaTram: string; thayKhoaCu: boolean }>(`/organizer/stations/${tram.maTram}/credential`, { method: "POST", body: why.trim() ? { lyDo: why.trim() } : {} });
      setKey(r.khoaTram);
      setWhy("");
      st.refetch();
      return r;
    }, (r) => t((r as { thayKhoaCu: boolean }).thayKhoaCu ? "Đã thay khóa. Khóa cũ hết hiệu lực ngay." : "Đã cấp khóa cho trạm."));
  }
  async function revoke() {
    if (!why.trim()) return b.setErr(t("Ghi lý do thu hồi khóa."));
    setKey("");
    await b.run(async () => {
      await api(`/organizer/stations/${tram.maTram}/credential`, { method: "DELETE", body: { lyDo: why.trim() } });
      setWhy("");
      st.refetch();
    }, t("Đã thu hồi khóa. Hộp đọc của trạm sẽ không gửi được dữ liệu."));
  }
  return (
    <div style={sx("padding:12px;background:#F4F6FA;display:grid;gap:10px")}>
      {st.isPending ? <RowSkeleton n={1} /> : st.isError ? <ErrorState error={st.error} onRetry={() => st.refetch()} /> : (
        <p style={sx("margin:0;font-size:14px;color:#3A4663")}>
          {active ? <><strong>{t("Đang có khóa.")}</strong> {t("Cập nhật lần cuối {gio}.", { gio: st.data.capNhatLuc ? clock(st.data.capNhatLuc) : "–" })}</> : st.data.daThuHoi ? <strong>{t("Khóa đã bị thu hồi.")}</strong> : <strong>{t("Trạm chưa có khóa.")}</strong>}
          {" "}{t("Hộp đọc gửi khóa này trong header X-Station-Api-Key. Khóa chỉ hiện một lần khi cấp.")}
        </p>
      )}
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end")}>
        <div style={sx("flex:1 1 240px")}><label data-req={active || undefined} htmlFor={`kw-${tram.maTram}`} style={lbl}>{t(active ? "Lý do (bắt buộc khi thay hoặc thu hồi)" : "Lý do")}</label><input id={`kw-${tram.maTram}`} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={t("Đổi hộp đọc dự phòng")} style={inp()} /></div>
        <button type="button" disabled={b.busy || st.isPending} onClick={issue} style={btnN}>{t(active ? "Thay khóa" : "Cấp khóa")}</button>
        {active && <button type="button" disabled={b.busy} onClick={revoke} style={btnD}>{t("Thu hồi")}</button>}
      </div>
      {key && (
        <div role="status" style={sx("padding:12px;background:#fff;border:2px solid #0F1A36")}>
          <div style={sx("font-weight:700;margin-bottom:6px")}>{t("Khóa mới, chép ngay vào cấu hình bridge của trạm. Đóng bảng này là không xem lại được.")}</div>
          <code style={sx("display:block;word-break:break-all;font-size:15px;padding:8px;background:#F4F6FA")}>{key}</code>
          <button type="button" onClick={() => navigator.clipboard?.writeText(key).then(() => setCopied(true))} style={{ ...btnL, marginTop: 8, minHeight: 40 }}>{t(copied ? "Đã chép" : "Chép khóa")}</button>
        </div>
      )}
      {b.err && <Notice>{t(b.err)}</Notice>}
      {b.ok && <p role="status" style={sx("margin:0;color:#00695E;font-weight:700")}>{b.ok}</p>}
    </div>
  );
}

function ImportForm({ maGiai, t: tram }: { maGiai: string; t: Station }) {
  const { t } = useT();
  const b = useBusy(maGiai);
  const [file, setFile] = useState<File | null>(null);
  const [reader, setReader] = useState(tram.dauDoc[0]?.maDauDoc ?? "R1");
  const [why, setWhy] = useState("");
  async function send() {
    if (!file || !why.trim() || !reader.trim()) return b.setErr(t("Chọn tệp, mã đầu đọc và ghi lý do."));
    const fd = new FormData();
    fd.append("maTram", tram.maTram);
    fd.append("maDauDoc", reader.trim());
    fd.append("lyDoImport", why.trim());
    fd.append("fileLuotDoc", file);
    await b.run(() => api<{ items: { status: string; code?: string }[] }>("/operator/rfid/import-backup-file", { method: "POST", body: fd }), (r) => {
      const items = (r as { items: { status: string; code?: string }[] }).items;
      const n = (s: string) => items.filter((x) => x.status === s).length;
      const codes = [...new Set(items.filter((x) => x.code && x.status !== "ACCEPTED").map((x) => x.code))];
      return t("Đã nhập {n} lượt: {nhan} nhận, {trung} trùng, {loai} bị từ chối", { n: items.length, nhan: n("ACCEPTED"), trung: n("DUPLICATE"), loai: n("REJECTED") + n("CONFLICT_PAYLOAD") }) + (codes.length ? ` (${t("mã lỗi: {ds}", { ds: codes.join(", ") })})` : "") + ".";
    });
  }
  return (
    <div style={sx("padding:12px;background:#F4F6FA;display:grid;gap:10px")}>
      <p style={sx("margin:0;font-size:14px;color:#3A4663")}>{t("Tệp CSV hoặc JSON xuất từ hộp đọc khi trạm mất mạng, mỗi dòng có maLuotDoc, maChip, timestampGoc, seqNo (tối đa 500 dòng).")}</p>
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end")}>
        <label style={{ ...btnL, position: "relative" }}>
          {file ? file.name : t("Chọn tệp")}
          <input type="file" accept=".csv,.json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} style={sx("position:absolute;inset:0;opacity:0;cursor:pointer")} />
        </label>
        <div style={sx("flex:0 1 120px")}><label data-req htmlFor={`rd-${tram.maTram}`} style={lbl}>{t("Mã đầu đọc")}</label><input id={`rd-${tram.maTram}`} value={reader} onChange={(e) => setReader(e.target.value)} style={inp()} /></div>
        <div style={sx("flex:1 1 220px")}><label data-req htmlFor={`why-${tram.maTram}`} style={lbl}>{t("Lý do nhập")}</label><input id={`why-${tram.maTram}`} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={t("Trạm mất mạng 06:10 đến 06:25")} style={inp()} /></div>
        <button type="button" disabled={b.busy} onClick={send} style={btnN}>{t(b.busy ? "Đang nhập…" : "Nhập")}</button>
      </div>
      {b.err && <Notice>{t(b.err)}</Notice>}
      {b.ok && <p role="status" style={sx("margin:0;color:#00695E;font-weight:700")}>{b.ok}</p>}
    </div>
  );
}
