"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import AdminShell, { H1, H2, btnL, btnN, inp, lbl } from "@/components/AdminShell";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api, apiBlob, errorText, saveBlob } from "@/lib/api";
import { fmtNumber } from "@/lib/format";
import { stamp, useAccess, useOpsRace } from "@/lib/ops";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

type Counts = {
  registered: number; approved: number; pending: number; canceled: number; rejected: number; paid: number; paymentPending: number;
  kitCollected: number; kitPending: number; started: number; finished: number; dns: number; dnf: number; dsq: number;
  waveCanceled: number; needsVerification: number; completionPercent: number | null;
};
type Stats = {
  raceName: string; asOf: string;
  versions: { id: string; name: string; currentLeaderboardVersion: { versionNumber: number; status: string } | null }[];
  totals: Counts;
  groups: (Counts & { distanceId: string; gender: string; ageGroupId: string | null; ageGroup: string | null })[];
  dangKyTheoTuan?: { tuanBatDau: string; soDon: number }[];
};

/** T2: đơn mới theo tuần (một chuỗi số liệu nên không cần chú giải). */
function Weekly({ rows }: { rows: { tuanBatDau: string; soDon: number }[] }) {
  const { t } = useT();
  const max = Math.max(1, ...rows.map((r) => r.soDon));
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return (
    <section aria-labelledby="h-tuan" style={sx("margin-top:16px;background:#fff;border:1px solid #DCE3EC;padding:18px")}>
      <h2 id="h-tuan" style={H2}>{t("Đăng ký mới theo tuần")}</h2>
      <div role="img" aria-label={rows.map((r) => t("Tuần từ {ngay}: {n} đơn", { ngay: dm(r.tuanBatDau), n: r.soDon })).join(". ")} style={sx("display:flex;align-items:flex-end;gap:8px;height:180px;padding-top:20px;border-bottom:1px solid #8391A8;overflow-x:auto")}>
        {rows.map((r) => (
          <div key={r.tuanBatDau} className="wk" title={t("Tuần từ {ngay}: {n} đơn", { ngay: dm(r.tuanBatDau), n: fmtNumber(r.soDon) })} style={sx("flex:1 0 36px;max-width:72px;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center")}>
            <span style={sx("font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;margin-bottom:4px")}>{fmtNumber(r.soDon)}</span>
            <span style={sx(`display:block;width:100%;height:${Math.max(2, Math.round((r.soDon / max) * 140))}px;background:#257de0`)} />
          </div>
        ))}
      </div>
      <div style={sx("display:flex;gap:8px;overflow-x:auto")}>
        {rows.map((r) => <span key={r.tuanBatDau} style={sx("flex:1 0 36px;max-width:72px;text-align:center;font-size:12px;color:#56617A;padding-top:4px")}>{dm(r.tuanBatDau)}</span>)}
      </div>
      <p style={sx("margin:6px 0 0;font-size:13px;color:#56617A")}>{t("Mỗi cột là một tuần, tính từ thứ Hai theo giờ Việt Nam. Theo bộ lọc đang chọn.")}</p>
    </section>
  );
}

/* Màu định danh theo bảng màu tham chiếu đã kiểm tra mù màu (thứ tự cố định). */
const OUTCOME: [keyof Counts, string, string][] = [
  ["finished", "Về đích", "#257de0"],
  ["dnf", "DNF", "#f47230"],
  ["dsq", "DSQ", "#00b894"],
  ["dns", "DNS", "#f2a600"],
  ["needsVerification", "Cần xác minh", "#ee7fac"],
];
const OTHER = "#C9D1DD";

export default function Page() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const acc = useAccess(maGiai);
  const race = useOpsRace(maGiai, acc?.role);
  return (
    <AdminShell maGiai={maGiai} active="stat">
      {acc && race.data && <Body maGiai={maGiai} org={acc.role === "org"} dists={race.data.cuLy} />}
      {race.isPending && <RowSkeleton n={3} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
    </AdminShell>
  );
}

function Body({ maGiai, org, dists }: { maGiai: string; org: boolean; dists: import("@/lib/races").Distance[] }) {
  const { t, lang } = useT();
  const [maCuLy, setCuLy] = useState("");
  const [maWave, setWave] = useState("");
  const [gioiTinh, setGt] = useState("");
  const [maNhomTuoi, setNt] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [tip, setTip] = useState("");
  const filters = { maCuLy: maCuLy || undefined, maWave: maWave || undefined, gioiTinh: gioiTinh || undefined, maNhomTuoi: maNhomTuoi || undefined };
  const q = useQuery({
    queryKey: ["stats", maGiai, filters],
    queryFn: ({ signal }) => api<Stats>(`/operator/races/${maGiai}/statistics`, { query: filters, signal }),
  });
  const d = dists.find((x) => x.maCuLy === maCuLy);
  const groups = d ? d.nhomTuoi : dists.flatMap((x) => x.nhomTuoi.map((g) => ({ ...g, label: `${x.tenCuLy} · ${g.label}` })));
  async function exportAs(format: "excel" | "pdf") {
    setBusy(format);
    setErr("");
    try {
      const qs = new URLSearchParams({ format, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) as Record<string, string> });
      saveBlob(await apiBlob(`/organizer/races/${maGiai}/reports/export?${qs}`), `bao-cao-giai.${format === "excel" ? "xlsx" : "pdf"}`);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy("");
    }
  }
  const tot = q.data?.totals;
  const funnel: [string, number, string][] = tot ? [
    [t("Đơn đăng ký"), tot.registered, t("{a} chờ duyệt, {b} bị từ chối hoặc hủy", { a: fmtNumber(tot.pending), b: fmtNumber(tot.rejected + tot.canceled) })],
    [t("Đã thanh toán"), tot.paid, t("{n} đang chờ thanh toán", { n: fmtNumber(tot.paymentPending) })],
    [t("Đã nhận race-kit"), tot.kitCollected, t("{n} đủ điều kiện nhưng chưa nhận", { n: fmtNumber(tot.kitPending) })],
    [t("Xuất phát"), tot.started, tot.waveCanceled ? t("{n} thuộc wave bị hủy", { n: fmtNumber(tot.waveCanceled) }) : ""],
    [t("Về đích"), tot.finished, tot.completionPercent != null ? t("{p}% số người xuất phát", { p: tot.completionPercent.toLocaleString(lang === "en" ? "en-US" : "vi-VN") }) : ""],
  ] : [];
  const top = Math.max(1, ...funnel.map((f) => f[1]));
  const base = tot ? Math.max(tot.kitCollected, OUTCOME.reduce((n, o) => n + (tot[o[0]] as number), 0)) : 0;
  const rest = tot ? Math.max(0, base - OUTCOME.reduce((n, o) => n + (tot[o[0]] as number), 0)) : 0;
  // Bảng theo cự ly: cộng các nhóm (giới tính × nhóm tuổi) của từng cự ly.
  const rows = q.data ? q.data.versions.map((v) => {
    const gs = q.data.groups.filter((g) => g.distanceId === v.id);
    const sum = (k: keyof Counts) => gs.reduce((n, g) => n + ((g[k] as number) ?? 0), 0);
    return { v, registered: sum("registered"), paid: sum("paid"), kit: sum("kitCollected"), started: sum("started"), finished: sum("finished"), dnf: sum("dnf"), dns: sum("dns"), dsq: sum("dsq") };
  }).filter((r) => !maCuLy || r.v.id === maCuLy) : [];
  const selStyle = inp();
  return (
    <>
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px")}>
        <div>
          <h1 style={H1}>{t("Thống kê")}</h1>
          {q.data && <p style={sx("margin:6px 0 0;color:#56617A")}>{t("Số liệu lúc {luc}", { luc: stamp(q.data.asOf) })}</p>}
        </div>
        {org && (
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
            <button type="button" style={btnN} disabled={!!busy} onClick={() => exportAs("excel")}>{t(busy === "excel" ? "Đang xuất…" : "Xuất Excel")}</button>
            <button type="button" style={btnL} disabled={!!busy} onClick={() => exportAs("pdf")}>{t(busy === "pdf" ? "Đang xuất…" : "Xuất PDF")}</button>
          </div>
        )}
      </div>
      {err && <div style={sx("margin-top:12px")}><Notice>{t(err)}</Notice></div>}
      <div role="group" aria-label={t("Bộ lọc")} style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-top:18px;padding:14px;background:#fff;border:1px solid #DCE3EC")}>
        <div>
          <label htmlFor="f1" style={lbl}>{t("Cự ly")}</label>
          <select id="f1" value={maCuLy} onChange={(e) => { setCuLy(e.target.value); setWave(""); setNt(""); }} style={selStyle}>
            <option value="">{t("Tất cả")}</option>
            {dists.map((x) => <option key={x.maCuLy} value={x.maCuLy}>{x.tenCuLy}</option>)}
          </select>
        </div>
        {d && d.wave.length > 1 && (
          <div>
            <label htmlFor="f4" style={lbl}>Wave</label>
            <select id="f4" value={maWave} onChange={(e) => setWave(e.target.value)} style={selStyle}>
              <option value="">{t("Tất cả")}</option>
              {d.wave.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="f2" style={lbl}>{t("Giới tính")}</label>
          <select id="f2" value={gioiTinh} onChange={(e) => setGt(e.target.value)} style={selStyle}>
            <option value="">{t("Tất cả")}</option><option value="MALE">{t("Nam")}</option><option value="FEMALE">{t("Nữ")}</option><option value="OTHER">{t("Khác")}</option>
          </select>
        </div>
        <div>
          <label htmlFor="f3" style={lbl}>{t("Nhóm tuổi")}</label>
          <select id="f3" value={maNhomTuoi} onChange={(e) => setNt(e.target.value)} style={selStyle}>
            <option value="">{t("Tất cả")}</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
        </div>
      </div>
      {q.isPending && <RowSkeleton n={4} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {tot && (
        <>
          <section style={sx("margin-top:16px;background:#fff;border:1px solid #DCE3EC;padding:18px")}>
            <h2 style={H2}>{t("Từ đăng ký đến về đích")}</h2>
            <p style={sx("margin:0 0 12px;color:#56617A;font-size:14px")}>{t("Số VĐV còn lại sau mỗi bước.")}</p>
            {funnel.map(([label, v, sub]) => (
              <div key={label} style={sx("display:grid;grid-template-columns:minmax(96px,140px) 1fr;gap:4px 12px;align-items:center;margin-top:10px")}>
                <div style={sx("font-weight:700")}>{label}</div>
                <div style={sx("display:flex;align-items:center;gap:10px;min-width:0")}>
                  <span title={`${label}: ${t("{n} VĐV", { n: fmtNumber(v) })}`} style={sx(`display:block;height:22px;width:${Math.max(v ? 1.5 : 0, (v / top) * 100)}%;max-width:calc(100% - 56px);background:#0F1A36;border-radius:0 4px 4px 0`)} />
                  <span style={sx("font-weight:800;font-variant-numeric:tabular-nums")}>{fmtNumber(v)}</span>
                </div>
                {sub && <div style={sx("grid-column:2;font-size:13px;color:#56617A")}>{sub}</div>}
              </div>
            ))}
          </section>

          <section style={sx("margin-top:16px;background:#fff;border:1px solid #DCE3EC;padding:18px")}>
            <h2 style={H2}>{t("Kết cục của {n} VĐV đã nhận race-kit", { n: fmtNumber(base) })}</h2>
            {base === 0 ? <p style={sx("margin:0;color:#56617A")}>{t("Chưa có VĐV nhận race-kit.")}</p> : (
              <>
                <div style={sx("position:relative;display:flex;gap:2px;height:36px;margin-top:6px")} onMouseLeave={() => setTip("")}>
                  {[...OUTCOME.map(([k, label, c]) => [label, tot[k] as number, c] as const), ["Chưa có kết cục", rest, OTHER] as const].filter((x) => x[1] > 0).map(([label, v, c], i, arr) => (
                    <button key={label} type="button" aria-label={`${t(label)}: ${t("{n} VĐV", { n: v })}`} onMouseEnter={() => setTip(`${t(label)}: ${t("{n} VĐV", { n: fmtNumber(v) })} (${Math.round((v / base) * 100)}%)`)} onFocus={() => setTip(`${t(label)}: ${t("{n} VĐV", { n: fmtNumber(v) })} (${Math.round((v / base) * 100)}%)`)} onBlur={() => setTip("")}
                      style={sx(`flex:${v} 1 0;min-width:6px;height:100%;padding:0;border:none;background:${c};cursor:default;border-radius:${i === 0 ? "4px 0 0 4px" : "0"}${i === arr.length - 1 ? ";border-radius:0 4px 4px 0" : ""}`)} />
                  ))}
                  {tip && <div role="tooltip" style={sx("position:absolute;left:0;top:42px;padding:6px 10px;background:#0F1A36;color:#fff;font-size:13px;font-weight:600;white-space:nowrap;z-index:1")}>{tip}</div>}
                </div>
                <ul style={sx("list-style:none;margin:16px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:8px 18px;font-size:14px")}>
                  {[...OUTCOME.map(([k, label, c]) => [label, tot[k] as number, c] as const), ["Chưa có kết cục", rest, OTHER] as const].map(([label, v, c]) => (
                    <li key={label} style={sx("display:flex;align-items:center;gap:6px")}><span aria-hidden="true" style={sx(`width:12px;height:12px;background:${c}`)} />{t(label)} <strong style={sx("font-variant-numeric:tabular-nums")}>{fmtNumber(v)}</strong></li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {(q.data?.dangKyTheoTuan?.length ?? 0) > 0 && <Weekly rows={q.data!.dangKyTheoTuan!} />}

          <section style={sx("margin-top:16px;background:#fff;border:1px solid #DCE3EC;padding:18px")}>
            <h2 style={H2}>{t("Bảng số liệu")}</h2>
            <div style={sx("overflow-x:auto")}>
              <table style={sx("width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums;min-width:640px")}>
                <thead>
                  <tr style={sx("text-align:right;color:#56617A")}>
                    <th style={sx("text-align:left;padding:8px 6px")}>{t("Cự ly")}</th><th style={sx("padding:8px 6px")}>{t("Đơn đăng ký")}</th><th style={sx("padding:8px 6px")}>{t("Thanh toán")}</th><th style={sx("padding:8px 6px")}>Race-kit</th><th style={sx("padding:8px 6px")}>{t("Xuất phát")}</th><th style={sx("padding:8px 6px")}>{t("Về đích")}</th><th style={sx("padding:8px 6px")}>DNF</th><th style={sx("padding:8px 6px")}>DNS</th><th style={sx("padding:8px 6px")}>DSQ</th><th style={sx("text-align:left;padding:8px 6px")}>{t("Bảng kết quả")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.v.id} style={sx("border-top:1px solid #EEF2F7;text-align:right")}>
                      <td style={sx("text-align:left;padding:8px 6px;font-weight:800")}>{r.v.name}</td>
                      <td style={sx("padding:8px 6px")}>{fmtNumber(r.registered)}</td><td style={sx("padding:8px 6px")}>{fmtNumber(r.paid)}</td><td style={sx("padding:8px 6px")}>{fmtNumber(r.kit)}</td>
                      <td style={sx("padding:8px 6px")}>{fmtNumber(r.started)}</td><td style={sx("padding:8px 6px")}>{fmtNumber(r.finished)}</td><td style={sx("padding:8px 6px")}>{fmtNumber(r.dnf)}</td><td style={sx("padding:8px 6px")}>{fmtNumber(r.dns)}</td><td style={sx("padding:8px 6px")}>{fmtNumber(r.dsq)}</td>
                      <td style={sx("text-align:left;padding:8px 6px")}>{r.v.currentLeaderboardVersion ? `${r.v.currentLeaderboardVersion.status} v${r.v.currentLeaderboardVersion.versionNumber}` : t("Chưa có")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
