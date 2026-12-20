"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import AdminShell, { H1, H2, area, btnD, btnL, btnO, lbl, tag } from "@/components/AdminShell";
import { ChangeFields, changeReady, fromChange, toThayDoi } from "@/components/ChangeFields";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDuration } from "@/lib/format";
import {
  CORRECTION_LABEL, DISPUTE_ACTION_LABEL, DISPUTE_LOOK, clock, stamp, useAccess, useDispute, useOpsRace, useRoster, useRun,
  type Access, type Change, type CorrectionAction, type DisputeItem,
} from "@/lib/ops";
import type { Distance } from "@/lib/races";
import { useT } from "@/lib/i18n";
import { mx, sx } from "@/lib/sx";

const GROUPS = [
  ["open", "Cần xử lý", ["DISPUTE_OPEN", "OPEN", "IN_REVIEW"]],
  ["wait", "Đang chờ", ["NEED_INFO", "PENDING_CORRECTION"]],
  ["done", "Đã đóng", ["ACCEPTED", "REJECTED", "EXPIRED_CLOSED"]],
] as const;
type Group = (typeof GROUPS)[number][0];

export default function Page() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const { t } = useT();
  const acc = useAccess(maGiai);
  const race = useOpsRace(maGiai, acc?.role);
  return (
    <AdminShell maGiai={maGiai} active="disp">
      <h1 style={H1}>{t("Khiếu nại")}</h1>
      {race.isPending && <RowSkeleton n={3} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {acc && race.data && <Disputes maGiai={maGiai} acc={acc} dists={race.data.cuLy} />}
    </AdminShell>
  );
}

type Row = DisputeItem & { d: Distance };

function Disputes({ maGiai, acc, dists }: { maGiai: string; acc: Access; dists: Distance[] }) {
  const { t } = useT();
  // API-74 trả kèm cự ly, BIB, họ tên nên chỉ cần một lần gọi cho cả giải.
  const q = useQuery({
    queryKey: ["disputes", maGiai],
    queryFn: ({ signal }) => api<{ items: DisputeItem[] }>("/disputes", { query: { maGiai, limit: 100 }, signal }),
  });
  const [group, setGroup] = useState<Group>("open");
  const [dist, setDist] = useState("");
  const [sel, setSel] = useState<string>();
  const all: Row[] = (q.data?.items ?? [])
    .flatMap((k) => { const d = dists.find((x) => x.maCuLy === k.maCuLy); return d ? [{ ...k, d }] : []; })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const inGroup = (k: Row, g: Group) => (GROUPS.find((x) => x[0] === g)![2] as readonly string[]).includes(k.ttXuLy);
  const shown = all.filter((k) => inGroup(k, group) && (!dist || k.d.maCuLy === dist));
  const cur = all.find((k) => k.maKhieuNai === sel) ?? shown[0];
  return (
    <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:16px;margin-top:18px;align-items:start")}>
      <section aria-label={t("Danh sách khiếu nại")} style={sx("background:#fff;border:1px solid #DCE3EC;padding:16px;min-width:0")}>
        <div role="group" aria-label={t("Lọc theo trạng thái")} style={sx("display:flex;flex-wrap:wrap;gap:6px")}>
          {GROUPS.map(([g, label]) => {
            const on = g === group;
            return (
              <button key={g} type="button" aria-pressed={on} onClick={() => { setGroup(g); setSel(undefined); }}
                style={sx(`min-height:40px;padding:0 12px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer`)}>
                {t(label)} ({all.filter((k) => inGroup(k, g)).length})
              </button>
            );
          })}
        </div>
        {dists.length > 1 && (
          <select aria-label={t("Lọc theo cự ly")} value={dist} onChange={(e) => { setDist(e.target.value); setSel(undefined); }} style={sx("margin-top:10px;width:100%;height:40px;padding:0 10px;border:1px solid #8391A8;border-radius:0;font:inherit;background:#fff")}>
            <option value="">{t("Tất cả cự ly")}</option>
            {dists.map((d) => <option key={d.maCuLy} value={d.maCuLy}>{d.tenCuLy}</option>)}
          </select>
        )}
        {q.isError && <div style={sx("margin-top:10px")}><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>}
        {q.isPending ? <RowSkeleton n={3} /> : shown.length === 0 ? (
          <p style={sx("margin:14px 0 0;color:#56617A")}>{t("Không có khiếu nại nào ở mục này.")}</p>
        ) : (
          <ul style={sx("list-style:none;margin:12px 0 0;padding:0")}>
            {shown.map((k) => {
              const on = k === cur;
              const lk = DISPUTE_LOOK[k.ttXuLy] ?? [k.ttXuLy, "#EEF2F7", "#3A4663"];
              return (
                <li key={k.maKhieuNai}>
                  <button type="button" aria-current={on || undefined} onClick={() => setSel(k.maKhieuNai)}
                    style={sx(`display:block;width:100%;text-align:left;padding:12px;margin-top:6px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1px solid ${on ? "#0F1A36" : "#DCE3EC"};border-radius:0;font:inherit;cursor:pointer`)}>
                    <span style={sx("display:flex;justify-content:space-between;gap:8px;align-items:flex-start")}>
                      <span style={sx("font-weight:700")}>{t(k.loaiKhieuNai)}</span>
                      <span style={tag(lk[1], lk[2])}>{t(lk[0])}</span>
                    </span>
                    <span style={sx("display:block;font-size:13px;margin-top:4px;opacity:.85")}>{k.soBIB ? `BIB ${k.soBIB}` : t("Chưa có BIB")}{k.hoTen ? ` · ${k.hoTen}` : ""}</span>
                    <span style={sx("display:block;font-size:13px;margin-top:2px;opacity:.85")}>{k.d.tenCuLy} · {t("gửi {luc}", { luc: stamp(k.createdAt) })}{k.ttXuLy === "NEED_INFO" && k.hanBoSung ? ` · ${t("hạn bổ sung {luc}", { luc: stamp(k.hanBoSung) })}` : ""}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section aria-label={t("Chi tiết khiếu nại")} style={sx("background:#fff;border:1px solid #DCE3EC;padding:18px;min-width:0")}>
        {cur ? <Detail key={cur.maKhieuNai} row={cur} maGiai={maGiai} acc={acc} pin={() => setSel(cur.maKhieuNai)} /> : <p style={sx("margin:0;color:#56617A")}>{t("Chọn một khiếu nại để xem chi tiết.")}</p>}
      </section>
    </div>
  );
}

function Detail({ row, maGiai, acc, pin }: { row: Row; maGiai: string; acc: Access; pin: () => void }) {
  const { t } = useT();
  const org = acc.role === "org";
  const q = useDispute(row.maKhieuNai);
  const roster = useRoster(maGiai, row.d.maCuLy, org);
  const r = useRun([["dispute", row.maKhieuNai], ["disputes", maGiai]]);
  const [reply, setReply] = useState("");
  const [propose, setPropose] = useState(false);
  const [action, setAction] = useState<CorrectionAction>("SUPPLEMENT_STATION_TIME");
  const [c, setC] = useState<Partial<Change>>({});
  if (q.isPending) return <RowSkeleton n={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const k = q.data;
  const lk = DISPUTE_LOOK[k.ttXuLy] ?? [k.ttXuLy, "#EEF2F7", "#3A4663"];
  const canDecide = (org || acc.can("HANDLE_DISPUTE")) && ["DISPUTE_OPEN", "OPEN", "IN_REVIEW", "PENDING_CORRECTION"].includes(k.ttXuLy);
  const redo = k.ttXuLy === "PENDING_CORRECTION";
  const proposalOk = !propose || changeReady(action, c);
  const decide = (quyetDinh: "ACCEPTED" | "REJECTED" | "NEED_INFO") => {
    pin();
    return r.run(
      () => api<{ ttXuLy: string }>(`/operator/disputes/${k.maKhieuNai}/resolve`, {
        method: "POST",
        body: {
          quyetDinh,
          lyDoQuyetDinh: reply.trim() || "Đã chấp nhận khiếu nại.",
          ...(k.phienBanHienHanh != null ? { phienBanDaDoiChieu: k.phienBanHienHanh } : {}),
          ...(quyetDinh === "ACCEPTED" && propose ? { duLieuDeXuatSua: toThayDoi(action, c) } : {}),
        },
      }),
      (x) => t("Đã lưu quyết định: {qd}.", { qd: DISPUTE_LOOK[x.ttXuLy] ? t(DISPUTE_LOOK[x.ttXuLy][0]) : x.ttXuLy }),
    );
  };
  return (
    <div>
      <div style={sx("display:flex;justify-content:space-between;gap:12px;align-items:flex-start")}>
        <div>
          <h2 style={H2}>{t(k.loaiKhieuNai)}</h2>
          <div style={sx("font-weight:700;margin-bottom:2px")}>{k.soBIB ? `BIB ${k.soBIB}` : t("Chưa có BIB")}{k.hoTen ? ` · ${k.hoTen}` : ""}</div>
          <div style={sx("font-size:14px;color:#56617A")}>{row.d.tenCuLy} · {t("gửi {luc}", { luc: stamp(row.createdAt) })} · {t("về bảng kết quả phiên bản {v}", { v: k.phienBanKhieuNai })}{k.phienBanHienHanh && k.phienBanHienHanh !== k.phienBanKhieuNai ? ` (${t("hiện hành: {v}", { v: k.phienBanHienHanh })})` : ""}</div>
        </div>
        <span style={tag(lk[1], lk[2])}>{t(lk[0])}</span>
      </div>
      {k.moTa && <p style={sx("margin:12px 0 0;white-space:pre-wrap;max-width:70ch")}>{k.moTa}</p>}
      <div style={sx("margin-top:12px;padding:12px;background:#F8FAFC;border:1px solid #EEF2F7;font-size:14px")}>
        <div style={sx("font-weight:700;margin-bottom:4px")}>{t("Minh chứng VĐV gửi")}</div>
        {k.tepMinhChungs.length === 0 ? <span style={sx("color:#56617A")}>{t("VĐV chưa đính kèm minh chứng.")}</span> : (
          <ul style={sx("margin:0;padding-left:18px")}>
            {k.tepMinhChungs.map((f, i) => (
              <li key={i}>{f.signedUrl ? <a href={f.signedUrl} target="_blank" rel="noreferrer">{f.tenTep ?? t("Tệp {n}", { n: i + 1 })}</a> : f.tenTep ?? t("Tệp {n}", { n: i + 1 })} <span style={sx("color:#56617A")}>({stamp(f.uploadedAt)})</span></li>
            ))}
          </ul>
        )}
      </div>
      {(k.lanBoSung?.length ?? 0) > 0 && (
        <div style={sx("margin-top:10px;padding:12px;background:#F8FAFC;border:1px solid #EEF2F7;font-size:14px")}>
          <div style={sx("font-weight:700;margin-bottom:4px")}>{t("VĐV bổ sung")}</div>
          {k.lanBoSung!.map((b, i) => <p key={i} style={sx("margin:4px 0 0;white-space:pre-wrap")}><span style={sx("color:#56617A")}>{stamp(b.createdAt)} · </span>{b.noiDung || t("Chỉ gửi thêm tệp.")}</p>)}
        </div>
      )}
      {(k.mocQuaTram?.length ?? 0) > 0 && (
        <div style={sx("margin-top:10px;font-size:14px")}>
          <div style={sx("font-weight:700;margin-bottom:4px")}>{t("Mốc hệ thống ghi nhận")}{k.ketQuaHienHanh ? ` · ${k.ketQuaHienHanh.ttThiDau}${k.ketQuaHienHanh.chipTimeSeconds != null ? ` · chip ${fmtDuration(k.ketQuaHienHanh.chipTimeSeconds)}` : ""}` : ""}</div>
          <table style={sx("width:100%;border-collapse:collapse")}>
            <tbody>
              {k.mocQuaTram!.map((m) => (
                <tr key={m.maTram} style={sx("border-top:1px solid #EEF2F7")}>
                  <td style={sx("padding:6px 8px 6px 0")}>{m.tenTram ?? m.loaiTram}</td>
                  <td style={sx(`padding:6px 0;text-align:right;font-variant-numeric:tabular-nums;${m.thoiDiem ? "" : "color:#B42318;font-weight:700"}`)}>{m.thoiDiem ? clock(m.thoiDiem) : t("Không có mốc")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {k.hanBoSung && k.ttXuLy === "NEED_INFO" && <p style={sx("margin:10px 0 0;color:#123F8C;font-weight:600")}>{t("VĐV có hạn bổ sung tới {luc}. Quá hạn, khiếu nại tự đóng.", { luc: stamp(k.hanBoSung) })}</p>}
      {k.lyDoQuyetDinh && <p style={sx("margin:10px 0 0;padding:10px 12px;background:#F1F5F9;border-left:3px solid #0F1A36")}><strong>{t("Phản hồi đã gửi:")}</strong> {k.lyDoQuyetDinh}</p>}
      {k.duLieuDeXuatSua && <p style={sx("margin:8px 0 0;font-size:14px")}><strong>{t("Đề xuất sửa:")}</strong> {CORRECTION_LABEL[k.duLieuDeXuatSua.action] ? t(CORRECTION_LABEL[k.duLieuDeXuatSua.action]) : k.duLieuDeXuatSua.action}</p>}
      {k.ttXuLy === "PENDING_CORRECTION" && (
        org ? (
          <Link href={`/quan-ly/giai/${maGiai}/ket-qua?culy=${row.d.maCuLy}&khieunai=${k.maKhieuNai}`} style={mx(btnO, "margin-top:12px")}>{t("Đến Kết quả để hiệu chỉnh, tạo phiên bản mới")}</Link>
        ) : <p style={sx("margin:10px 0 0;color:#7A4E00;font-weight:600")}>{t("Đã chấp nhận, chờ Ban tổ chức hiệu chỉnh kết quả.")}</p>
      )}

      {canDecide && (
        <div style={sx("margin-top:16px;padding-top:14px;border-top:1px solid #EEF2F7")}>
          {redo && <p style={sx("margin:0 0 10px;font-size:14px;color:#56617A;max-width:70ch")}>{t("Có thể xét lại khiếu nại đang chờ hiệu chỉnh: đổi đề xuất sửa, chấp nhận không kèm đề xuất để đóng đơn, hoặc từ chối.")}</p>}
          <label htmlFor="ph" style={lbl}>{t("Phản hồi gửi cho VĐV")}</label>
          <textarea id="ph" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={t("Bắt buộc khi từ chối hoặc yêu cầu bổ sung.")} style={area()} />
          <label style={sx("display:flex;gap:8px;align-items:center;margin-top:10px;min-height:40px;font-weight:600;cursor:pointer")}>
            <input type="checkbox" checked={propose} onChange={(e) => { setPropose(e.target.checked); if (e.target.checked && k.duLieuDeXuatSua) { setAction(k.duLieuDeXuatSua.action); setC(fromChange(k.duLieuDeXuatSua)); } }} style={sx("width:20px;height:20px")} />
            {t("Kèm đề xuất sửa kết quả khi chấp nhận")}
          </label>
          {propose && (
            <div style={sx("margin-top:6px;padding:12px;background:#F8FAFC;border:1px solid #EEF2F7")}>
              <p style={sx("margin:0 0 8px;font-size:13px;color:#7A4E00")}>{t("Ban tổ chức phải hiệu chỉnh đúng nội dung này. Hệ thống kiểm tra đề xuất ngay khi chấp nhận: Bổ sung mốc chỉ cho trạm chưa có mốc, Sửa giờ qua trạm cho trạm đã có mốc.")}</p>
              {!org && <p style={sx("margin:0 0 8px;font-size:13px;color:#56617A")}>{t("Danh sách VĐV chỉ Ban tổ chức xem được. Bạn vẫn đề xuất được giờ súng của wave.")}</p>}
              <ChangeFields d={row.d} roster={roster.data?.items ?? []} action={action} setAction={(x) => { setAction(x); setC({}); }} c={c} set={(key, v) => setC((x) => ({ ...x, [key]: v }))} />
            </div>
          )}
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:12px")}>
            <button type="button" disabled={r.busy || !proposalOk} onClick={() => decide("ACCEPTED")} style={mx(btnO, (r.busy || !proposalOk) && "background:#EEF2F7;color:#56617A;cursor:not-allowed")}>{t("Chấp nhận")}</button>
            <button type="button" disabled={r.busy || !reply.trim()} onClick={() => decide("NEED_INFO")} style={mx(btnL, !reply.trim() && "opacity:.45;cursor:not-allowed")}>{t("Yêu cầu bổ sung")}</button>
            <button type="button" disabled={r.busy || !reply.trim()} onClick={() => decide("REJECTED")} style={mx(btnD, !reply.trim() && "opacity:.45;cursor:not-allowed")}>{t("Từ chối")}</button>
          </div>
          <p style={sx("margin:10px 0 0;font-size:13px;color:#56617A;max-width:70ch")}>{t("Yêu cầu bổ sung cho VĐV 48 giờ, quá hạn thì khiếu nại tự đóng. Chấp nhận khi bảng đã chốt sẽ chuyển sang Chờ hiệu chỉnh để Ban tổ chức tạo phiên bản mới.")}</p>
        </div>
      )}
      {!canDecide && ["DISPUTE_OPEN", "OPEN", "IN_REVIEW"].includes(k.ttXuLy) && <p style={sx("margin:14px 0 0;color:#56617A")}>{t("Bạn chỉ có quyền xem. Quyết định cần quyền Xử lý khiếu nại.")}</p>}
      {r.err && <div style={sx("margin-top:10px")}><Notice>{t(r.err)}</Notice></div>}
      {r.ok && <div style={sx("margin-top:10px")}><Notice tone="ok">{r.ok}</Notice></div>}

      {k.lichSu.length > 0 && (
        <details style={sx("margin-top:16px")}>
          <summary style={sx("cursor:pointer;font-weight:700;min-height:32px")}>{t("Lịch sử xử lý")} ({k.lichSu.length})</summary>
          <ol style={sx("margin:6px 0 0;padding-left:18px;font-size:14px;color:#3A4663")}>
            {k.lichSu.map((h, i) => <li key={h.id ?? i}>{stamp(h.createdAt)} · {DISPUTE_ACTION_LABEL[h.action] ? t(DISPUTE_ACTION_LABEL[h.action]) : h.action.replaceAll("_", " ").toLowerCase()}{h.reason ? `: ${h.reason}` : ""}</li>)}
          </ol>
        </details>
      )}
    </div>
  );
}
