"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Suspense, useState } from "react";
import AdminShell, { H1, H2, btnL, btnN, btnO, inp, lbl, tag } from "@/components/AdminShell";
import { ChangeFields, changeReady, fromChange, toThayDoi } from "@/components/ChangeFields";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDuration } from "@/lib/format";
import { STATUS_LABEL } from "@/lib/results";
import {
  COMPETITION_LABEL, SYNC_LABEL, clock, flagText, isoToLocal, localToIso, newKey, useAccess, useAnomalies, useBoards, useOpsRace,
  useDispute, useRoster, useRun, type Access, type Anomaly, type BoardVersion, type Change, type CorrectionAction, type ReadLogs,
} from "@/lib/ops";
import type { Distance } from "@/lib/races";
import { mx, sx } from "@/lib/sx";

export default function Page() {
  return (
    <Suspense>
      <Results />
    </Suspense>
  );
}

function Results() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const acc = useAccess(maGiai);
  const race = useOpsRace(maGiai, acc?.role);
  const params = useSearchParams();
  const router = useRouter();
  const list = (race.data?.cuLy ?? []).filter((d) => !d.huyLuc);
  const d = list.find((x) => x.maCuLy === params.get("culy")) ?? list[0];
  const pick = (id: string) => router.replace(`/quan-ly/giai/${maGiai}/ket-qua?culy=${id}`, { scroll: false });
  return (
    <AdminShell maGiai={maGiai} active="res">
      <h1 style={H1}>Kết quả</h1>
      <p style={sx("margin:6px 0 0;color:#56617A;max-width:70ch")}>Kiểm tra các VĐV có dữ liệu thiếu hoặc bất thường, xác nhận đã xác minh, rồi chốt và công bố từng cự ly.</p>
      {race.isPending && <RowSkeleton n={3} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {acc && race.data && !d && <p style={sx("margin:20px 0;color:#56617A")}>Giải chưa có cự ly.</p>}
      {acc && d && (
        <>
          <div role="group" aria-label="Chọn cự ly" style={sx("display:flex;flex-wrap:wrap;gap:6px;margin-top:18px")}>
            {list.map((x) => {
              const on = x === d;
              return (
                <button key={x.maCuLy} type="button" aria-pressed={on} onClick={() => pick(x.maCuLy)}
                  style={sx(`min-height:44px;padding:0 18px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer`)}>
                  {x.tenCuLy}
                </button>
              );
            })}
          </div>
          <Board key={d.maCuLy} maGiai={maGiai} d={d} acc={acc} khieuNai={params.get("khieunai") ?? undefined} />
        </>
      )}
    </AdminShell>
  );
}

const STAGES: [BoardVersion["status"], string][] = [
  ["PROVISIONAL", "Tính từ dữ liệu các trạm"],
  ["VERIFIED", "Đã kiểm tra bất thường"],
  ["FINAL", "Khóa bảng, tạo chứng nhận"],
  ["PUBLISHED", "Công khai, nhận khiếu nại"],
];

type FullRow = {
  maKQ_VDV: string; maDangKy: string; soBIB: string | null; hoTen: string | null; wave: string | null; ttThiDau: string;
  gioiTinh: string | null; nhomTuoi: string | null; chipTimeSeconds: number | null; gunTimeSeconds: number | null;
  hangGioiTinh: number | null; hangNhomTuoi: number | null; lyDo: string | null;
};
type Full = { phienBan: { soPhienBan: number; ttBang: string } | null; cacPhienBan: { soPhienBan: number; ttBang: string }[]; items: FullRow[] };
const BOARD_LABEL: Record<string, string> = { PROVISIONAL: "Tạm thời", VERIFIED: "Đã xác minh", FINAL: "Đã chốt", PUBLISHED: "Đã công bố" };

/** API-91: bảng đầy đủ của phiên bản hiện hành hoặc phiên bản cũ, cho BTC và PTCM. */
function FullResults({ d }: { d: Distance }) {
  const [v, setV] = useState<number>();
  const [gender, setGender] = useState("");
  const [find, setFind] = useState("");
  const q = useQuery({
    queryKey: ["boards", d.maCuLy, "full", v ?? "cur"],
    queryFn: ({ signal }) => api<Full>(`/operator/distances/${d.maCuLy}/results`, { query: { phienBan: v }, signal }),
  });
  const rows = (q.data?.items ?? []).filter((x) =>
    (!gender || x.gioiTinh === gender) &&
    (!find.trim() || `${x.soBIB ?? ""} ${x.hoTen ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())));
  const th = sx("padding:8px 6px;white-space:nowrap");
  return (
    <section aria-label="Bảng kết quả đầy đủ" style={sx("margin-top:16px;background:#fff;border:1px solid #DCE3EC;padding:18px")}>
      <div style={sx("display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;justify-content:space-between")}>
        <h2 style={mx(H2, "margin:0")}>Bảng kết quả {q.data?.phienBan ? `v${q.data.phienBan.soPhienBan} · ${BOARD_LABEL[q.data.phienBan.ttBang] ?? q.data.phienBan.ttBang}` : ""}</h2>
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
          <input aria-label="Tìm BIB hoặc tên" placeholder="Tìm BIB hoặc tên" value={find} onChange={(e) => setFind(e.target.value)} style={sx("height:40px;padding:0 10px;border:1px solid #8391A8;border-radius:0;font:inherit;width:180px")} />
          <select aria-label="Giới tính" value={gender} onChange={(e) => setGender(e.target.value)} style={sx("height:40px;padding:0 8px;border:1px solid #8391A8;border-radius:0;font:inherit;background:#fff")}>
            <option value="">Mọi giới tính</option><option value="MALE">Nam</option><option value="FEMALE">Nữ</option>
          </select>
          {(q.data?.cacPhienBan.length ?? 0) > 1 && (
            <select aria-label="Phiên bản" value={v ?? ""} onChange={(e) => setV(e.target.value ? Number(e.target.value) : undefined)} style={sx("height:40px;padding:0 8px;border:1px solid #8391A8;border-radius:0;font:inherit;background:#fff")}>
              <option value="">Phiên bản hiện hành</option>
              {q.data!.cacPhienBan.map((x) => <option key={x.soPhienBan} value={x.soPhienBan}>v{x.soPhienBan} · {BOARD_LABEL[x.ttBang] ?? x.ttBang}</option>)}
            </select>
          )}
        </div>
      </div>
      {q.isPending && <RowSkeleton n={3} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div style={sx("overflow-x:auto;margin-top:10px")}>
          <table style={sx("width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums")}>
            <thead><tr style={sx("text-align:left;color:#56617A")}><th style={th}>Hạng GT</th><th style={th}>Hạng nhóm</th><th style={th}>BIB</th><th style={th}>VĐV</th><th style={th}>Nhóm tuổi</th><th style={th}>Trạng thái</th><th style={th}>Gun time</th><th style={th}>Chip time</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.maKQ_VDV} style={sx("border-top:1px solid #EEF2F7")}>
                  <td style={sx("padding:8px 6px;font-weight:800")}>{x.hangGioiTinh ?? "–"}</td>
                  <td style={sx("padding:8px 6px")}>{x.hangNhomTuoi ?? "–"}</td>
                  <td style={sx("padding:8px 6px")}>{x.soBIB ?? "–"}</td>
                  <td style={sx("padding:8px 6px")}>{x.hoTen ?? "–"}</td>
                  <td style={sx("padding:8px 6px")}>{x.nhomTuoi ?? "–"}</td>
                  <td style={sx(`padding:8px 6px;font-weight:700;color:${STATUS_LABEL[x.ttThiDau]?.[1] ?? "#3A4663"}`)} title={x.lyDo ?? undefined}>{STATUS_LABEL[x.ttThiDau]?.[0] ?? x.ttThiDau}</td>
                  <td style={sx("padding:8px 6px")}>{x.gunTimeSeconds != null ? fmtDuration(x.gunTimeSeconds) : "–"}</td>
                  <td style={sx("padding:8px 6px")}>{x.chipTimeSeconds != null ? fmtDuration(x.chipTimeSeconds) : "–"}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} style={sx("padding:12px 6px;color:#56617A")}>Không có VĐV phù hợp.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Board({ maGiai, d, acc, khieuNai }: { maGiai: string; d: Distance; acc: Access; khieuNai?: string }) {
  const org = acc.role === "org";
  const boards = useBoards(d.maCuLy);
  const anoms = useAnomalies(d.maCuLy);
  const roster = useRoster(maGiai, d.maCuLy, org);
  const names = new Map((roster.data?.items ?? []).map((r) => [r.maDangKy, r.hoTen ?? ""]));
  const r = useRun([["boards", d.maCuLy], ["anoms", d.maCuLy], ["ops-dash", maGiai]]);
  const [sel, setSel] = useState<string>();
  const [forcing, setForcing] = useState(false);
  const [why, setWhy] = useState("");
  const [fixing, setFixing] = useState(!!khieuNai);
  const [saved, setSaved] = useState("");
  const versions = boards.data?.items ?? [];
  const cur = versions.reduce<BoardVersion | undefined>((a, b) => (!a || b.versionNumber > a.versionNumber ? b : a), undefined);
  const stage = cur ? STAGES.findIndex((s) => s[0] === cur.status) : -1;
  const items = anoms.data?.items ?? [];
  const open = items.length;
  const unsynced = anoms.data?.tramChuaDongBo ?? [];
  const canVerify = org || acc.can("VERIFY_ANOMALY");
  const picked = items.find((a) => a.maKQ_VDV === sel) ?? items[0];
  const stationName = (id: string) => d.tram.find((t) => t.id === id)?.name ?? "Trạm";

  const recalc = () =>
    r.run(() => api(`/operator/distances/${d.maCuLy}/recalculate`, { method: "POST" }), "Đã tính lại thành tích. Bảng đầy đủ ở cuối trang.");

  let cta: { title: string; body: string; btn?: [string, () => void, boolean] } = { title: "", body: "" };
  if (!cur) {
    cta = {
      title: "Chưa có bảng kết quả",
      body: "Bảng tạm thời được tạo khi cự ly đóng ở màn Điều hành. Nếu cự ly đã đóng mà chưa có bảng, bấm Tính thành tích.",
      btn: canVerify ? ["Tính thành tích", recalc, false] : undefined,
    };
  } else if (stage === 0) {
    cta = {
      title: open ? `Còn ${open} kết quả cần kiểm tra` : "Sẵn sàng xác nhận",
      body: open ? "Đây là những VĐV có dữ liệu thiếu hoặc bất thường. Kiểm tra hết rồi xác nhận đã xác minh. Trong lúc chờ, kết quả vẫn mang nhãn Tạm thời." : "Đã kiểm tra xong toàn bộ. Xác nhận để chuyển sang bước chốt.",
      btn: canVerify ? ["Xác nhận đã xác minh", () => r.run(() => api(`/operator/result-boards/${cur.id}/verify`, { method: "POST" }), "Bảng đã chuyển sang Đã xác minh."), open > 0] : undefined,
    };
  } else if (stage === 1) {
    cta = org
      ? { title: "Sẵn sàng chốt", body: `Chốt để khóa bảng kết quả (bản chốt v${cur.versionNumber}) và tạo chứng nhận.`, btn: ["Chốt kết quả", () => r.run(() => api(`/organizer/result-boards/${cur.id}/finalize`, { method: "POST", body: {} }), "Đã chốt bảng kết quả."), false] }
      : { title: "Chờ Organizer", body: "Chỉ Organizer mới được chốt và công bố. Bạn đã xong phần của mình ở cự ly này." };
  } else if (stage === 2) {
    cta = org
      ? { title: "Sẵn sàng công bố", body: "VĐV nhận thông báo và tải được chứng nhận. Khiếu nại mở thêm 48 giờ.", btn: ["Công bố kết quả", () => r.run(() => api(`/organizer/result-boards/${cur.id}/publish`, { method: "POST" }), "Đã công bố kết quả."), false] }
      : { title: "Chờ Organizer", body: "Chỉ Organizer mới được chốt và công bố. Bạn đã xong phần của mình ở cự ly này." };
  } else if (cur) {
    cta = {
      title: `Đã công bố phiên bản ${cur.versionNumber}`,
      body: `${cur.publishedAt ? `Công bố lúc ${clock(cur.publishedAt)}. ` : ""}${cur.versionNumber > 1 ? "Trang công khai ghi Đã cập nhật." : "Trang công khai ghi Chính thức."}`,
    };
  }
  const canForce = org && stage === 1 && unsynced.length > 0;

  return (
    <div style={sx("margin-top:16px")}>
      {(boards.isError || anoms.isError) && <ErrorState error={boards.error ?? anoms.error} onRetry={() => { boards.refetch(); anoms.refetch(); }} />}
      <section aria-label="Trạng thái bảng kết quả" style={sx("background:#fff;border:1px solid #DCE3EC;padding:18px")}>
        <ol style={sx("list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px")}>
          {STAGES.map(([code, note], i) => {
            const done = i < stage, now = i === stage;
            return (
              <li key={code} aria-current={now ? "step" : undefined} style={sx(`display:flex;gap:10px;align-items:flex-start;padding:10px;border-top:4px solid ${done || now ? "#FF5A1F" : "#DCE3EC"};background:${now ? "#FFF4EE" : "transparent"}`)}>
                <span aria-hidden="true" style={sx(`flex:none;display:grid;place-items:center;width:28px;height:28px;background:${done ? "#0F1A36" : now ? "#FF5A1F" : "#EEF2F7"};color:${done ? "#fff" : "#0F1A36"};font-weight:800`)}>{done ? "✓" : i + 1}</span>
                <span>
                  <span style={sx("display:block;font-family:'Barlow Condensed',system-ui,sans-serif;font-weight:800;font-size:17px;text-transform:uppercase")}>{code === "FINAL" && cur ? `Đã chốt v${cur.versionNumber}` : BOARD_LABEL[code]}</span>
                  <span style={sx("display:block;font-size:13px;color:#56617A")}>{note}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <div style={sx("display:flex;flex-wrap:wrap;gap:12px 24px;justify-content:space-between;align-items:center;margin-top:14px;padding-top:14px;border-top:1px solid #EEF2F7")}>
          <div style={sx("max-width:62ch")}>
            <div style={sx("font-weight:800;font-size:17px")}>{boards.isPending ? "Đang tải…" : cta.title}</div>
            <div style={sx("color:#3A4663;font-size:14px;margin-top:2px")}>{cta.body}</div>
          </div>
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
            {cta.btn && (
              <button type="button" disabled={cta.btn[2] || r.busy} onClick={cta.btn[1]}
                style={mx(btnO, cta.btn[2] && "background:#EEF2F7;color:#56617A;cursor:not-allowed")}>
                {r.busy ? "Đang xử lý…" : cta.btn[0]}
              </button>
            )}
            {canForce && <button type="button" style={btnL} onClick={() => setForcing(!forcing)}>Chốt bất chấp</button>}
            {cur && stage === 0 && canVerify && <button type="button" style={btnL} disabled={r.busy} onClick={recalc}>Tính lại thành tích</button>}
            {stage === 3 && <Link href={`/ket-qua?giai=${maGiai}&culy=${d.maCuLy}`} style={btnL}>Xem trang công khai</Link>}
            {org && stage >= 2 && !fixing && <button type="button" style={btnN} onClick={() => setFixing(true)}>Hiệu chỉnh kết quả</button>}
          </div>
        </div>
        {unsynced.length > 0 && <div style={sx("margin-top:12px")}><Notice tone="warn">{unsynced.length} trạm chưa xác nhận đồng bộ đủ dữ liệu khi đóng cự ly: {unsynced.map(stationName).join(", ")}.</Notice></div>}
        {forcing && cur && (
          <div style={sx("display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-top:12px;padding:12px;background:#FFF4EE")}>
            <div style={sx("flex:1 1 320px")}>
              <label htmlFor="ldc" style={lbl}>Vì sao chốt khi còn trạm chưa đồng bộ? (lưu vào lịch sử)</label>
              <input id="ldc" value={why} onChange={(e) => setWhy(e.target.value)} style={inp()} />
            </div>
            <button type="button" style={btnO} disabled={!why.trim() || r.busy}
              onClick={async () => { if (await r.run(() => api(`/organizer/result-boards/${cur.id}/finalize`, { method: "POST", body: { chotBatChap: true, lyDoChotBatChap: why.trim() } }), "Đã chốt bảng kết quả (bất chấp).")) setForcing(false); }}>
              Xác nhận chốt
            </button>
          </div>
        )}
        {r.err && <div style={sx("margin-top:12px")}><Notice>{r.err}</Notice></div>}
        {r.ok && <div style={sx("margin-top:12px")}><Notice tone="ok">{r.ok}</Notice></div>}
      </section>

      {fixing && cur && org && <Correction maGiai={maGiai} d={d} version={cur.versionNumber} khieuNai={khieuNai} roster={roster.data?.items ?? []} onClose={() => setFixing(false)} />}

      <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:16px;margin-top:16px;align-items:start")}>
        <section style={sx("background:#fff;border:1px solid #DCE3EC;padding:18px;min-width:0")}>
          <h2 style={H2}>Kết quả cần kiểm tra ({open})</h2>
          {saved && <div style={sx("margin-bottom:10px")}><Notice tone="ok">{saved}</Notice></div>}
          {anoms.isPending ? <RowSkeleton n={3} /> : items.length === 0 ? (
            <p style={sx("margin:8px 0 0;color:#56617A")}>Không còn kết quả nào cần kiểm tra ở cự ly này.</p>
          ) : (
            <div style={sx("overflow-x:auto")}>
              <table style={sx("width:100%;border-collapse:collapse;font-size:14px")}>
                <thead>
                  <tr style={sx("text-align:left;color:#56617A")}>
                    <th style={sx("padding:8px 6px")}>BIB</th><th style={sx("padding:8px 6px")}>VĐV</th><th style={sx("padding:8px 6px")}>Vấn đề</th><th style={sx("padding:8px 6px")}>Trạng thái</th><th style={sx("padding:8px 6px")}><span style={sx("position:absolute;left:-9999px")}>Mở</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((a) => {
                    const lk = COMPETITION_LABEL[a.ttThiDau] ?? [a.ttThiDau, "#EEF2F7", "#3A4663"];
                    const on = a === picked;
                    return (
                      <tr key={a.maKQ_VDV} style={sx(`border-top:1px solid #EEF2F7;background:${on ? "#FFF4EE" : "transparent"}`)}>
                        <td style={sx("padding:10px 6px;font-weight:800")}>{a.soBIB ?? "–"}</td>
                        <td style={sx("padding:10px 6px")}>{a.hoTen || names.get(a.maDangKy) || "–"}</td>
                        <td style={sx("padding:10px 6px")}>{(a.timingEvidence.flags ?? []).map(flagText).join(", ") || "–"}</td>
                        <td style={sx("padding:10px 6px")}><span style={tag(lk[1], lk[2])}>{lk[0]}</span></td>
                        <td style={sx("padding:6px")}><button type="button" aria-label={`Xem BIB ${a.soBIB ?? ""}`} onClick={() => setSel(a.maKQ_VDV)} style={mx("min-height:40px;padding:0 12px", btnL)}>Xem</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <aside aria-label="Kiểm tra kết quả" style={sx("background:#fff;border:1px solid #DCE3EC;padding:18px;min-width:0")}>
          {picked ? (
            <Inspect key={picked.maKQ_VDV} a={picked} d={d} acc={acc} name={picked.hoTen || names.get(picked.maDangKy)} locked={stage > 0} boardKey={d.maCuLy} maGiai={maGiai} onDone={setSaved} />
          ) : (
            <p style={sx("margin:0;color:#56617A")}>Chọn một VĐV ở danh sách để xem các mốc qua trạm và kết luận.</p>
          )}
        </aside>
      </div>

      {cur && <FullResults d={d} />}
    </div>
  );
}

type Verdict = "CONFIRM_FINISHED" | "SUPPLEMENT_STATION_TIME" | "UPDATE_STATION_TIME" | "CONFIRM_DNF" | "CONFIRM_DNS" | "SET_DSQ" | "CONFIRM_WAVE_CANCELED";
const VERDICTS: [Verdict, string, "VERIFY_ANOMALY" | "CONFIRM_DNS_DNF_DSQ"][] = [
  ["CONFIRM_FINISHED", "Về đích hợp lệ", "VERIFY_ANOMALY"],
  ["SUPPLEMENT_STATION_TIME", "Bổ sung mốc thiếu", "VERIFY_ANOMALY"],
  ["UPDATE_STATION_TIME", "Sửa giờ qua trạm", "VERIFY_ANOMALY"],
  ["CONFIRM_DNF", "DNF", "CONFIRM_DNS_DNF_DSQ"],
  ["CONFIRM_DNS", "DNS", "CONFIRM_DNS_DNF_DSQ"],
  ["SET_DSQ", "DSQ", "CONFIRM_DNS_DNF_DSQ"],
  ["CONFIRM_WAVE_CANCELED", "Wave bị hủy", "CONFIRM_DNS_DNF_DSQ"],
];

function Inspect({ a, d, acc, name, locked, boardKey, maGiai, onDone }: { a: Anomaly; d: Distance; acc: Access; name?: string; locked: boolean; boardKey: string; maGiai: string; onDone: (m: string) => void }) {
  const logs = useQuery({ queryKey: ["read-logs", a.maDangKy], queryFn: ({ signal }) => api<ReadLogs>(`/operator/registrations/${a.maDangKy}/read-logs`, { signal }) });
  const r = useRun([["anoms", boardKey], ["boards", boardKey], ["read-logs", a.maDangKy], ["ops-dash", maGiai]]);
  const options = VERDICTS.filter((v) => acc.can(v[2]) && (v[0] !== "CONFIRM_WAVE_CANCELED" || d.wave.some((w) => w.status === "CANCELED")));
  const first = a.ttThiDau === "PROPOSED_DNS" ? "CONFIRM_DNS" : a.ttThiDau === "PROPOSED_DNF" ? "CONFIRM_DNF" : "CONFIRM_FINISHED";
  const [pick, setPick] = useState<Verdict | undefined>(options.find((o) => o[0] === first)?.[0] ?? options[0]?.[0]);
  const stations = [...d.tram].sort((x, y) => x.sequenceOrder - y.sequenceOrder);
  const passages = a.timingEvidence.passages ?? [];
  const missing = stations.find((t) => !passages.some((p) => p.checkpointId === t.id));
  const [maTram, setMaTram] = useState(missing?.id ?? stations[0]?.id ?? "");
  const gun = d.wave.find((w) => w.gunStartTime)?.gunStartTime;
  const [at, setAt] = useState(isoToLocal(passages[passages.length - 1]?.timestamp ?? gun ?? null));
  const [note, setNote] = useState("");
  const needTime = pick === "SUPPLEMENT_STATION_TIME" || pick === "UPDATE_STATION_TIME";
  const cant = !pick || !note.trim() || (needTime && (!maTram || !at)) || r.busy;
  return (
    <div>
      <div style={sx("font-weight:800;font-size:18px")}>{name ? `${name}, ` : ""}BIB {a.soBIB ?? "–"}</div>
      <div style={sx("color:#A8340A;font-weight:600;margin-top:2px")}>{(a.timingEvidence.flags ?? []).map(flagText).join(" · ") || "Cần kiểm tra"}</div>
      <div style={sx("font-size:13px;color:#56617A;margin-top:2px")}>Chip {a.timingEvidence.chipId ?? "chưa gắn"}</div>
      <ol aria-label="Mốc qua trạm" style={sx("list-style:none;margin:14px 0 0;padding:0;border-left:3px solid #0F1A36")}>
        {stations.map((t) => {
          const p = passages.find((x) => x.checkpointId === t.id);
          return (
            <li key={t.id} style={sx("display:flex;justify-content:space-between;gap:12px;padding:8px 12px;border-bottom:1px solid #EEF2F7")}>
              <span style={sx("font-weight:700")}>{t.name ?? "Trạm"}</span>
              <span style={sx(`font-variant-numeric:tabular-nums;${p ? "" : "color:#A8340A;font-weight:700"}`)}>{p ? clock(p.timestamp) : "Không có"}</span>
            </li>
          );
        })}
      </ol>
      {logs.data && (
        <details style={sx("margin-top:10px;font-size:14px")}>
          <summary style={sx("cursor:pointer;font-weight:700;min-height:32px")}>Lượt đọc gốc ({logs.data.luotDocGoc.length}) và phiếu dự phòng ({logs.data.phieuDuPhong.length})</summary>
          <ul style={sx("margin:6px 0 0;padding-left:18px;color:#3A4663")}>
            {logs.data.luotDocGoc.map((l) => (
              <li key={l.id}>{(d.tram.find((t) => t.id === l.checkpointId)?.name ?? "Trạm")} · {clock(l.deviceTimestamp)} · {SYNC_LABEL[l.syncSource] ?? l.syncSource}{l.readerId ? ` · đầu đọc ${l.readerId}` : ""}{l.isDuplicate ? " · trùng" : ""}</li>
            ))}
            {logs.data.phieuDuPhong.map((p) => <li key={p.id}>Phiếu dự phòng {clock(p.createdAt)}{p.reason ? `: ${p.reason}` : ""}</li>)}
          </ul>
        </details>
      )}
      {locked ? (
        <p style={sx("margin:14px 0 0;color:#3A4663;font-size:14px")}>Bảng đã qua bước Tạm thời nên không sửa trực tiếp được. Organizer dùng Hiệu chỉnh kết quả để tạo phiên bản mới.</p>
      ) : options.length === 0 ? (
        <p style={sx("margin:14px 0 0;color:#3A4663;font-size:14px")}>Bạn chỉ có quyền xem. Kết luận cần quyền Xác minh bất thường hoặc Xác nhận DNS, DNF, DSQ.</p>
      ) : (
        <div style={sx("margin-top:16px")}>
          <fieldset style={sx("border:none;margin:0;padding:0")}>
            <legend style={sx("font-weight:800;margin-bottom:8px")}>Kết luận</legend>
            <div style={sx("display:flex;flex-wrap:wrap;gap:6px")}>
              {options.map(([v, label]) => (
                <button key={v} type="button" aria-pressed={pick === v} onClick={() => setPick(v)}
                  style={sx(`min-height:40px;padding:0 12px;background:${pick === v ? "#0F1A36" : "#fff"};color:${pick === v ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer`)}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          {needTime && (
            <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:12px")}>
              <div>
                <label htmlFor="tram" style={lbl}>Trạm</label>
                <select id="tram" value={maTram} onChange={(e) => setMaTram(e.target.value)} style={inp()}>
                  {stations.map((t) => <option key={t.id} value={t.id}>{t.name ?? "Trạm"}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="moc" style={lbl}>Giờ qua trạm</label>
                <input id="moc" type="datetime-local" step={1} value={at} onChange={(e) => setAt(e.target.value)} style={inp()} />
              </div>
            </div>
          )}
          <label htmlFor="ly" style={mx("margin-top:12px", lbl)}>{pick === "SET_DSQ" ? "Lý do truất quyền (bắt buộc)" : needTime ? "Căn cứ: biên bản, ảnh, phiếu dự phòng (bắt buộc)" : "Ghi chú kết luận (bắt buộc)"}</label>
          <input id="ly" value={note} onChange={(e) => setNote(e.target.value)} style={inp()} />
          <button type="button" disabled={cant} style={mx("margin-top:12px;width:100%", btnO, cant ? "background:#EEF2F7;color:#56617A;cursor:not-allowed" : "")}
            onClick={() => r.run(() => api<{ ttThiDau: string }>(`/operator/results/${a.maKQ_VDV}/resolve-anomaly`, { method: "PUT", body: { action: pick, lyDo: note.trim(), ...(needTime ? { maTram, timestampBoSung: localToIso(at) } : {}) } }), (x: { ttThiDau: string }) => {
              const m = `Đã lưu kết luận cho BIB ${a.soBIB ?? ""}: ${COMPETITION_LABEL[x.ttThiDau]?.[0] ?? x.ttThiDau}.`;
              onDone(m);
              return m;
            })}>
            {r.busy ? "Đang lưu…" : "Lưu kết luận"}
          </button>
          {r.err && <div style={sx("margin-top:10px")}><Notice>{r.err}</Notice></div>}
          {r.ok && <div style={sx("margin-top:10px")}><Notice tone="ok">{r.ok}</Notice></div>}
        </div>
      )}
    </div>
  );
}

function Correction({ maGiai, d, version, khieuNai, roster, onClose }: { maGiai: string; d: Distance; version: number; khieuNai?: string; roster: { maDangKy: string; soBib: string | null; hoTen?: string }[]; onClose: () => void }) {
  const r = useRun([["boards", d.maCuLy], ["anoms", d.maCuLy], ["disputes"]]);
  const [action, setAction] = useState<CorrectionAction>("SUPPLEMENT_STATION_TIME");
  const [c, setC] = useState<Partial<Change>>({});
  const [why, setWhy] = useState("");
  // Hiệu chỉnh theo khiếu nại: điền sẵn đề xuất sửa mà người xử lý khiếu nại đã lưu (API-75).
  const [linked, setLinked] = useState(!!khieuNai);
  const k = useDispute(khieuNai);
  const [filled, setFilled] = useState(false);
  if (k.data && !filled) {
    setFilled(true);
    if (k.data.duLieuDeXuatSua) {
      setAction(k.data.duLieuDeXuatSua.action);
      setC(fromChange(k.data.duLieuDeXuatSua));
    }
    if (k.data.lyDoQuyetDinh) setWhy(k.data.lyDoQuyetDinh);
  }
  const [res, setRes] = useState<{ newVersion: number; affectedRunnersCount: number; certificateTemplateRequired: boolean }>();
  const set = (k: keyof Change, v: string) => setC((x) => ({ ...x, [k]: v }));
  const cant = !why.trim() || !changeReady(action, c) || r.busy;
  async function submit() {
    const thayDoi = toThayDoi(action, c);
    const out = await r.run(
      () => api<{ newVersion: number; affectedRunnersCount: number; certificateTemplateRequired: boolean }>(`/organizer/distances/${d.maCuLy}/corrections`, {
        method: "POST",
        headers: { "Idempotency-Key": newKey() },
        body: { expectedVersion: version, ...(khieuNai && linked ? { maKhieuNai: khieuNai } : {}), thayDoi, lyDoHieuChinh: why.trim() },
      }),
      (x) => `Đã tạo phiên bản ${x.newVersion}. ${x.affectedRunnersCount} VĐV bị ảnh hưởng.`,
    );
    if (out) {
      setRes(out);
      setC({});
      setWhy("");
    }
  }
  return (
    <section aria-label="Hiệu chỉnh kết quả" style={sx("margin-top:16px;background:#fff;border:2px solid #0F1A36;padding:18px")}>
      <div style={sx("display:flex;justify-content:space-between;gap:12px;align-items:flex-start")}>
        <div>
          <h2 style={H2}>Hiệu chỉnh, tạo phiên bản {version + 1}</h2>
          <p style={sx("margin:0;color:#3A4663;font-size:14px;max-width:70ch")}>Phiên bản {version} được giữ lại trong lịch sử. Chứng nhận của VĐV bị ảnh hưởng sẽ được cấp lại.{khieuNai && linked ? " Lần hiệu chỉnh này gắn với khiếu nại đã chấp nhận, đề xuất sửa đã được điền sẵn." : ""}</p>
          {khieuNai && k.data?.duLieuDeXuatSua && (
            <label style={sx("display:flex;gap:8px;align-items:center;margin-top:8px;min-height:40px;font-size:14px;cursor:pointer")}>
              <input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} style={sx("width:20px;height:20px")} />
              Gắn với khiếu nại (nội dung phải đúng đề xuất đã lưu, khi xong khiếu nại tự đóng)
            </label>
          )}
        </div>
        <button type="button" onClick={onClose} style={btnL}>Đóng</button>
      </div>
      <ChangeFields d={d} roster={roster} action={action} setAction={(x) => { setAction(x); setC({}); }} c={c} set={set} />
      <label htmlFor="cwhy" style={mx("margin-top:12px", lbl)}>Lý do hiệu chỉnh (VĐV bị ảnh hưởng sẽ thấy)</label>
      <input id="cwhy" value={why} onChange={(e) => setWhy(e.target.value)} style={inp()} />
      <button type="button" disabled={cant} onClick={submit} style={mx("margin-top:12px", btnO, cant ? "background:#EEF2F7;color:#56617A;cursor:not-allowed" : "")}>{r.busy ? "Đang tạo…" : `Tạo phiên bản ${version + 1}`}</button>
      {r.err && <div style={sx("margin-top:10px")}><Notice>{r.err}</Notice></div>}
      {r.ok && <div style={sx("margin-top:10px")}><Notice tone="ok">{r.ok}</Notice></div>}
      {res?.certificateTemplateRequired && (
        <div style={sx("margin-top:10px")}><Notice tone="warn">Cự ly chưa có mẫu chứng nhận nên chứng nhận mới chưa được cấp. <Link href={`/quan-ly/giai/${maGiai}/chung-nhan?culy=${d.maCuLy}`}>Tải mẫu chứng nhận</Link>.</Notice></div>
      )}
    </section>
  );
}
