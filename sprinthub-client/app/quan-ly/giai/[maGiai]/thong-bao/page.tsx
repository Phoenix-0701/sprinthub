"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import AdminShell, { H1, H2, area, btnO, inp, lbl, tag } from "@/components/AdminShell";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { fmtNumber, fmtTime } from "@/lib/format";
import { useOrgRace, type OrgRaceDetail } from "@/lib/organizer";
import { activeDistances, sortDistances } from "@/lib/races";
import { sx } from "@/lib/sx";

type Scope = "ALL" | "BY_DISTANCE" | "BY_WAVE" | "BY_AGE_GROUP" | "PERSONNEL";
type Sent = { at: string; title: string; scope: string; n: number; state: string };

const SCOPES: [Scope, string][] = [
  ["ALL", "Tất cả VĐV"], ["BY_DISTANCE", "Theo cự ly"], ["BY_WAVE", "Theo wave"], ["BY_AGE_GROUP", "Theo nhóm tuổi"], ["PERSONNEL", "Nhân sự (staff và PTCM)"],
];

export default function Page() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const race = useOrgRace(maGiai);
  return (
    <AdminShell maGiai={maGiai} active="noti">
      {race.isPending && <RowSkeleton n={3} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {race.data && <Body r={race.data} />}
    </AdminShell>
  );
}

function Body({ r }: { r: OrgRaceDetail }) {
  const dists = sortDistances(activeDistances(r.cuLy));
  const [scope, setScope] = useState<Scope>("ALL");
  const [targets, setTargets] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState<Sent[]>([]);

  // Danh sách để chọn khi gửi theo cự ly, wave hoặc nhóm tuổi.
  const options: { id: string; label: string }[] =
    scope === "BY_DISTANCE" ? dists.map((d) => ({ id: d.maCuLy, label: d.tenCuLy }))
      : scope === "BY_WAVE" ? dists.flatMap((d) => d.wave.map((w) => ({ id: w.id, label: `${d.tenCuLy} · ${w.name}` })))
        : scope === "BY_AGE_GROUP" ? dists.flatMap((d) => d.nhomTuoi.map((g) => ({ id: g.id, label: `${d.tenCuLy} · ${g.label}` })))
          : [];
  const needTargets = options.length > 0 || ["BY_DISTANCE", "BY_WAVE", "BY_AGE_GROUP"].includes(scope);
  const scopeText = needTargets ? options.filter((o) => targets.includes(o.id)).map((o) => o.label).join(", ") : SCOPES.find((s) => s[0] === scope)![1];

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setShow(true);
    setErr("");
    if (!title.trim() || !body.trim()) return setErr("Điền tiêu đề và nội dung.");
    if (needTargets && !targets.length) return setErr("Chọn ít nhất một nhóm người nhận.");
    setBusy(true);
    try {
      const res = await api<{ soNguoiNhan: number | string; trangThai: string }>(`/organizer/races/${r.maGiai}/notifications`, {
        method: "POST",
        body: { tieuDe: title.trim(), noiDung: body.trim(), phamVi: scope, ...(needTargets ? { targetIds: targets } : {}) },
      });
      setSent([{ at: new Date().toISOString(), title: title.trim(), scope: scopeText, n: Number(res.soNguoiNhan), state: res.trangThai }, ...sent]);
      setTitle("");
      setBody("");
      setShow(false);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 style={H1}>Gửi thông báo</h1>
      <p style={sx("margin:4px 0 0;color:#56617A")}>Thông báo vào hộp chuông của người nhận và gửi kèm email.</p>
      <div style={sx("display:flex;flex-wrap:wrap;gap:28px 40px;margin-top:24px;align-items:flex-start")}>
        <form onSubmit={send} noValidate style={sx("flex:999 1 460px;min-width:0")}>
          <fieldset style={sx("border:none;margin:0;padding:0")}>
            <legend style={{ ...lbl, padding: 0 }}>Gửi tới</legend>
            <div role="radiogroup" style={sx("display:flex;flex-wrap:wrap;gap:6px")}>
              {SCOPES.map(([k, label]) => {
                const on = k === scope;
                return (
                  <button key={k} type="button" role="radio" aria-checked={on} onClick={() => { setScope(k); setTargets([]); }}
                    style={sx(`min-height:44px;padding:0 14px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:${on ? 700 : 500};cursor:pointer`)}>
                    {label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {needTargets && (
            <fieldset style={sx("border:none;margin:12px 0 0;padding:12px;background:#fff;border:1px solid #CBD5E1;display:flex;flex-wrap:wrap;gap:4px 16px")}>
              <legend style={sx("font-size:14px;font-weight:600;padding:0 4px")}>Chọn nhóm nhận</legend>
              {!options.length && <span style={sx("font-size:14px;color:#56617A")}>Giải chưa có mục nào để chọn.</span>}
              {options.map((o) => (
                <label key={o.id} style={sx("display:flex;align-items:center;gap:8px;min-height:40px;cursor:pointer;font-size:14px")}>
                  <input type="checkbox" checked={targets.includes(o.id)} onChange={() => setTargets(targets.includes(o.id) ? targets.filter((x) => x !== o.id) : [...targets, o.id])} style={sx("width:18px;height:18px;accent-color:#0F1A36")} />
                  {o.label}
                </label>
              ))}
            </fieldset>
          )}
          <div style={sx("margin-top:16px")}>
            <label htmlFor="tb-tieu-de" style={lbl}>Tiêu đề</label>
            <input id="tb-tieu-de" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} placeholder="Ví dụ: Thay đổi điểm nhận race-kit" style={inp(show && !title.trim())} />
          </div>
          <div style={sx("margin-top:12px")}>
            <label htmlFor="tb-noi-dung" style={lbl}>Nội dung</label>
            <textarea id="tb-noi-dung" rows={6} value={body} onChange={(e) => setBody(e.target.value)} style={area(show && !body.trim())} />
          </div>
          {err && <div style={sx("margin-top:12px")}><Notice>{err}</Notice></div>}
          <button type="submit" disabled={busy} style={{ ...btnO, marginTop: 16 }}>{busy ? "Đang gửi…" : "Gửi thông báo"}</button>
          <p style={sx("margin:8px 0 0;font-size:14px;color:#56617A")}>Hệ thống báo số người nhận sau khi gửi.</p>
        </form>

        <aside aria-label="Xem trước" style={sx("flex:1 1 300px;min-width:0")}>
          <h2 style={{ ...H2, fontSize: 17 }}>Người nhận sẽ thấy</h2>
          <div style={sx("background:#fff;border:1px solid #CBD5E1;box-shadow:0 8px 24px rgba(15,26,54,.08)")}>
            <div style={sx("padding:10px 14px;background:#0F1A36;color:#fff;font-size:13px;font-weight:600")}>Thông báo · {r.tenGiai}</div>
            <div style={sx("padding:14px;border-left:4px solid #FF5A1F")}>
              <p style={sx("margin:0;font-weight:700")}>{title || "Tiêu đề thông báo"}</p>
              <p style={sx("margin:6px 0 0;font-size:14px;color:#3A4663;white-space:pre-line")}>{body || "Nội dung thông báo"}</p>
            </div>
          </div>
          {sent.length > 0 && (
            <div style={sx("margin-top:24px")}>
              <h2 style={{ ...H2, fontSize: 17 }}>Vừa gửi</h2>
              <ul style={sx("list-style:none;margin:0;padding:0")}>
                {sent.map((m, i) => (
                  <li key={i} style={sx("padding:10px 0;border-top:1px solid #CBD5E1")}>
                    <div style={sx("display:flex;justify-content:space-between;gap:8px")}>
                      <strong style={sx("min-width:0")}>{m.title}</strong>
                      <span style={sx("flex:none;font-size:13px;color:#56617A")}>{fmtTime(m.at)}</span>
                    </div>
                    <div style={sx("display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px;font-size:14px;color:#3A4663")}>
                      {m.scope}
                      <span style={tag(m.n ? "#D6F5F0" : "#FCEFC9", m.n ? "#00695E" : "#7A4E00")}>{m.n ? `${fmtNumber(m.n)} NGƯỜI NHẬN` : "KHÔNG CÓ NGƯỜI NHẬN"}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
