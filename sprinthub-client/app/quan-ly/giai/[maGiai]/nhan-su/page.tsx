"use client";

import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import AdminShell, { H1, H2, btnD, btnL, btnN, inp, lbl, tag } from "@/components/AdminShell";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { useOrgRace, type OrgRaceDetail } from "@/lib/organizer";
import { activeDistances, sortDistances } from "@/lib/races";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

type Perm = "VIEW_PROVISIONAL" | "VERIFY_ANOMALY" | "CONFIRM_DNS_DNF_DSQ" | "HANDLE_DISPUTE" | "VIEW_STATS";
type Member = {
  maNhanSu: string; email: string; hoTen?: string | null; sdt?: string | null; chucDanh: "PTCM" | "STAFF"; status: "INVITED" | "ACTIVE" | "REVOKED";
  quyenChuyenMon: Perm[]; assignedCheckpointIds: string[]; loaiNhiemVu: "KIT_COUNTER" | "CHECKPOINT_STATION" | null; khuVucTruc: string | null;
};

const PERMS: [Perm, string][] = [
  ["VIEW_PROVISIONAL", "Xem kết quả tạm thời"], ["VERIFY_ANOMALY", "Xác minh bất thường"], ["CONFIRM_DNS_DNF_DSQ", "Xác nhận DNS, DNF, DSQ"],
  ["HANDLE_DISPUTE", "Xử lý khiếu nại"], ["VIEW_STATS", "Xem thống kê"],
];
const STATE: Record<string, [string, string, string]> = {
  ACTIVE: ["ĐANG HOẠT ĐỘNG", "#D6F5F0", "#00695E"], INVITED: ["ĐÃ GỬI LỜI MỜI", "#FCEFC9", "#7A4E00"], REVOKED: ["ĐÃ THU HỒI", "#EEF2F7", "#3A4663"],
};
const emailOk = (s: string) => /^\S+@\S+\.\S+$/.test(s.trim());
const card = sx("background:#fff;border:1px solid #CBD5E1;padding:16px 18px");

export default function Page() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const race = useOrgRace(maGiai);
  return (
    <AdminShell maGiai={maGiai} active="team">
      {race.isPending && <RowSkeleton n={4} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {race.data && <Body r={race.data} />}
    </AdminShell>
  );
}

function usePeople(maGiai: string) {
  return useQuery({ queryKey: ["org-personnel", maGiai], queryFn: ({ signal }) => api<{ items: Member[] }>(`/organizer/races/${maGiai}/personnel`, { signal }) });
}

function Body({ r }: { r: OrgRaceDetail }) {
  const { t } = useT();
  const people = usePeople(r.maGiai);
  const [showOld, setShowOld] = useState(false);
  const all = people.data?.items ?? [];
  const live = all.filter((m) => m.status !== "REVOKED");
  const old = all.filter((m) => m.status === "REVOKED");
  const leads = live.filter((m) => m.chucDanh === "PTCM");
  const staff = live.filter((m) => m.chucDanh === "STAFF");
  return (
    <>
      <h1 style={H1}>{t("Nhân sự và phân quyền")}</h1>
      <p style={sx("margin:4px 0 0;color:#56617A")}>{t("Mời người phụ trách chuyên môn và nhân viên trực quầy, trực trạm cho {ten}. Người được mời nhận email, đăng nhập bằng email đó là có quyền.", { ten: r.tenGiai })}</p>
      {people.isPending && <div style={sx("margin-top:20px")}><RowSkeleton n={3} /></div>}
      {people.isError && <ErrorState error={people.error} onRetry={() => people.refetch()} />}
      {people.data && (
        <>
          <section aria-labelledby="ptcm" style={sx("margin-top:28px")}>
            <h2 id="ptcm" style={H2}>{t("Phụ trách chuyên môn")}</h2>
            <p style={sx("margin:0 0 12px;color:#56617A;font-size:14px")}>{t("Xác minh bất thường, xác nhận DNS/DNF/DSQ và xử lý khiếu nại. Người đã đăng ký chạy giải này không làm được.")}</p>
            <InviteLead r={r} />
            <div style={sx("display:grid;grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr));gap:12px;margin-top:12px")}>
              {leads.map((m) => <LeadCard key={m.maNhanSu} r={r} m={m} />)}
            </div>
            {!leads.length && <p style={sx("margin:12px 0 0;color:#56617A")}>{t("Chưa có ai. Giải cần ít nhất một người để xác minh kết quả và xử lý khiếu nại.")}</p>}
          </section>
          <section aria-labelledby="staff" style={sx("margin-top:36px")}>
            <h2 id="staff" style={H2}>{t("Nhân viên tác nghiệp")}</h2>
            <p style={sx("margin:0 0 12px;color:#56617A;font-size:14px")}>{t("Trực quầy phát race-kit hoặc trực trạm bấm giờ. Một người có thể trực nhiều trạm.")}</p>
            <InviteStaff r={r} />
            <Posts r={r} staff={staff} />
          </section>
          {old.length > 0 && (
            <div style={sx("margin-top:28px")}>
              <button type="button" aria-expanded={showOld} onClick={() => setShowOld(!showOld)} style={sx("min-height:44px;padding:0;background:none;border:none;font:inherit;font-weight:600;color:#0F1A36;text-decoration:underline;cursor:pointer")}>
                {t(showOld ? "Ẩn {n} người đã thu hồi" : "Xem {n} người đã thu hồi", { n: old.length })}
              </button>
              {showOld && <ul style={sx("margin:6px 0 0;padding-left:18px;color:#56617A")}>{old.map((m) => <li key={m.maNhanSu}>{m.email} ({m.chucDanh === "PTCM" ? "PTCM" : t("nhân viên")})</li>)}</ul>}
            </div>
          )}
        </>
      )}
    </>
  );
}

function useAct(maGiai: string) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr("");
    try {
      await fn();
      qc.invalidateQueries({ queryKey: ["org-personnel", maGiai] });
      return true;
    } catch (e) {
      setErr(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, err, setErr, run };
}

function InviteLead({ r }: { r: OrgRaceDetail }) {
  const { t } = useT();
  const [email, setEmail] = useState("");
  const [perms, setPerms] = useState<Perm[]>(PERMS.slice(0, 4).map((p) => p[0]));
  const a = useAct(r.maGiai);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!emailOk(email)) return a.setErr("Email chưa đúng định dạng.");
    if (!perms.length) return a.setErr("Chọn ít nhất một quyền.");
    if (await a.run(() => api(`/organizer/races/${r.maGiai}/personnel/ptcm`, { method: "POST", body: { email: email.trim(), quyenChuyenMon: perms } }))) setEmail("");
  }
  return (
    <form onSubmit={send} noValidate style={card}>
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end")}>
        <div style={sx("flex:1 1 260px")}>
          <label data-req htmlFor="moi-ptcm" style={lbl}>{t("Mời qua email")}</label>
          <input id="moi-ptcm" type="email" value={email} onChange={(e) => { setEmail(e.target.value); a.setErr(""); }} placeholder="ten@example.com" style={inp(!!a.err)} />
        </div>
        <button type="submit" disabled={a.busy} style={btnN}>{t(a.busy ? "Đang gửi…" : "Gửi lời mời")}</button>
      </div>
      <fieldset style={sx("border:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:4px 16px")}>
        <legend style={sx("font-size:14px;font-weight:600;margin-bottom:4px;padding:0")}>{t("Quyền được giao")}</legend>
        {PERMS.map(([k, label]) => (
          <label key={k} style={sx("display:flex;align-items:center;gap:8px;min-height:40px;cursor:pointer;font-size:14px")}>
            <input type="checkbox" checked={perms.includes(k)} onChange={() => setPerms(perms.includes(k) ? perms.filter((p) => p !== k) : [...perms, k])} style={sx("width:18px;height:18px;accent-color:#0F1A36")} />
            {t(label)}
          </label>
        ))}
      </fieldset>
      {a.err && <div style={sx("margin-top:8px")}><Notice>{t(a.err)}</Notice></div>}
    </form>
  );
}

function LeadCard({ r, m }: { r: OrgRaceDetail; m: Member }) {
  const { t } = useT();
  const a = useAct(r.maGiai);
  const [ask, setAsk] = useState(false);
  const st = STATE[m.status];
  const toggle = (p: Perm) => {
    const next = m.quyenChuyenMon.includes(p) ? m.quyenChuyenMon.filter((x) => x !== p) : [...m.quyenChuyenMon, p];
    if (!next.length) return a.setErr("Cần giữ ít nhất một quyền. Muốn bỏ hẳn, bấm Thu hồi.");
    a.run(() => api(`/organizer/races/${r.maGiai}/personnel/${m.maNhanSu}`, { method: "PUT", body: { quyenChuyenMon: next } }));
  };
  return (
    <div style={card}>
      <div style={sx("display:flex;justify-content:space-between;gap:8px;align-items:flex-start")}>
        <span style={sx("min-width:0;overflow-wrap:anywhere")}>{m.hoTen ? <><strong>{m.hoTen}</strong><span style={sx("display:block;font-size:13px;color:#56617A")}>{m.email}{m.sdt ? ` · ${m.sdt}` : ""}</span></> : <strong>{m.email}</strong>}</span>
        <span style={tag(st[1], st[2])}>{t(st[0])}</span>
      </div>
      <ul style={sx(`list-style:none;margin:10px 0 0;padding:0;opacity:${a.busy ? 0.6 : 1}`)}>
        {PERMS.map(([k, label]) => (
          <li key={k}>
            <label style={sx("display:flex;align-items:center;gap:8px;min-height:40px;cursor:pointer;font-size:14px")}>
              <input type="checkbox" checked={m.quyenChuyenMon.includes(k)} disabled={a.busy} onChange={() => toggle(k)} style={sx("width:18px;height:18px;accent-color:#0F1A36")} />
              {t(label)}
            </label>
          </li>
        ))}
      </ul>
      <div style={sx("margin-top:8px")}>
        {!ask ? <button type="button" onClick={() => setAsk(true)} style={btnD}>{t("Thu hồi")}</button> : (
          <span style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:center")}>
            <span style={sx("font-weight:600;color:#A8340A")}>{t("Thu hồi quyền của người này?")}</span>
            <button type="button" disabled={a.busy} onClick={() => a.run(() => api(`/organizer/races/${r.maGiai}/personnel/${m.maNhanSu}`, { method: "DELETE" }))} style={btnD}>{t("Thu hồi")}</button>
            <button type="button" onClick={() => setAsk(false)} style={btnL}>{t("Không")}</button>
          </span>
        )}
      </div>
      {a.err && <div style={sx("margin-top:8px")}><Notice>{t(a.err)}</Notice></div>}
    </div>
  );
}

/** Các vị trí trực: quầy race-kit và từng trạm của từng cự ly. */
function usePosts(r: OrgRaceDetail) {
  const { t } = useT();
  const dists = sortDistances(activeDistances(r.cuLy));
  const many = dists.length > 1;
  return dists.flatMap((d) => [...d.tram].sort((a, b) => a.sequenceOrder - b.sequenceOrder).map((c) => ({
    id: c.id,
    name: `${many ? `${d.tenCuLy} · ` : ""}${c.name ?? (c.checkpointType === "START" ? t("Xuất phát") : c.checkpointType === "FINISH" ? t("Về đích") : t("Trạm {n}", { n: c.sequenceOrder }))}`,
  })));
}

function InviteStaff({ r }: { r: OrgRaceDetail }) {
  const { t } = useT();
  const posts = usePosts(r);
  const [email, setEmail] = useState("");
  const [kind, setKind] = useState<"KIT_COUNTER" | "CHECKPOINT_STATION">("KIT_COUNTER");
  const [cps, setCps] = useState<string[]>([]);
  const [zone, setZone] = useState("");
  const a = useAct(r.maGiai);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!emailOk(email)) return a.setErr("Email chưa đúng định dạng.");
    if (kind === "CHECKPOINT_STATION" && !cps.length) return a.setErr("Chọn ít nhất một trạm cho người trực trạm.");
    const body = { email: email.trim(), loaiNhiemVu: kind, ...(kind === "CHECKPOINT_STATION" ? { assignedCheckpointIds: cps } : {}), ...(zone.trim() ? { khuVucTruc: zone.trim() } : {}) };
    if (await a.run(() => api(`/organizer/races/${r.maGiai}/personnel/staff`, { method: "POST", body }))) {
      setEmail("");
      setCps([]);
      setZone("");
    }
  }
  return (
    <form onSubmit={send} noValidate style={card}>
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end")}>
        <div style={sx("flex:2 1 240px")}>
          <label data-req htmlFor="moi-staff" style={lbl}>{t("Email nhân viên")}</label>
          <input id="moi-staff" type="email" value={email} onChange={(e) => { setEmail(e.target.value); a.setErr(""); }} placeholder="ten@example.com" style={inp(!!a.err)} />
        </div>
        <div style={sx("flex:1 1 180px")}>
          <label data-req htmlFor="nhiem-vu" style={lbl}>{t("Nhiệm vụ")}</label>
          <select id="nhiem-vu" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} style={inp()}>
            <option value="KIT_COUNTER">{t("Quầy race-kit")}</option>
            <option value="CHECKPOINT_STATION">{t("Trạm bấm giờ")}</option>
          </select>
        </div>
        <div style={sx("flex:1 1 180px")}>
          <label htmlFor="khu-vuc" style={lbl}>{t("Khu vực trực (nếu có)")}</label>
          <input id="khu-vuc" value={zone} onChange={(e) => setZone(e.target.value)} placeholder={t("Quầy số 2")} style={inp()} />
        </div>
        <button type="submit" disabled={a.busy} style={btnN}>{t(a.busy ? "Đang gửi…" : "Gửi lời mời")}</button>
      </div>
      {kind === "CHECKPOINT_STATION" && (
        <fieldset style={sx("border:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:4px 16px")}>
          <legend style={sx("font-size:14px;font-weight:600;margin-bottom:4px;padding:0")}>{t("Trạm phụ trách")}</legend>
          {posts.length === 0 && <span style={sx("font-size:14px;color:#56617A")}>{t("Chưa có trạm. Thêm tuyến đường trong Thông tin giải trước.")}</span>}
          {posts.map((p) => (
            <label key={p.id} style={sx("display:flex;align-items:center;gap:8px;min-height:40px;cursor:pointer;font-size:14px")}>
              <input type="checkbox" checked={cps.includes(p.id)} onChange={() => setCps(cps.includes(p.id) ? cps.filter((x) => x !== p.id) : [...cps, p.id])} style={sx("width:18px;height:18px;accent-color:#0F1A36")} />
              {p.name}
            </label>
          ))}
        </fieldset>
      )}
      {a.err && <div style={sx("margin-top:8px")}><Notice>{t(a.err)}</Notice></div>}
    </form>
  );
}

function Posts({ r, staff }: { r: OrgRaceDetail; staff: Member[] }) {
  const { t } = useT();
  const posts = [{ id: "kit", name: t("Quầy race-kit") }, ...usePosts(r)];
  const a = useAct(r.maGiai);
  const at = (id: string) => staff.filter((m) => (id === "kit" ? m.loaiNhiemVu === "KIT_COUNTER" : m.assignedCheckpointIds.includes(id)));
  function remove(m: Member, post: string) {
    const rest = m.assignedCheckpointIds.filter((x) => x !== post);
    // Bỏ khỏi trạm cuối cùng (hoặc khỏi quầy) nghĩa là thu hồi người đó.
    if (post === "kit" || !rest.length) return a.run(() => api(`/organizer/races/${r.maGiai}/personnel/${m.maNhanSu}`, { method: "DELETE" }));
    return a.run(() => api(`/organizer/races/${r.maGiai}/personnel/${m.maNhanSu}`, { method: "PUT", body: { assignedCheckpointIds: rest } }));
  }
  return (
    <>
      <div style={sx(`display:grid;grid-template-columns:repeat(auto-fill,minmax(min(240px,100%),1fr));gap:12px;margin-top:12px;opacity:${a.busy ? 0.6 : 1}`)}>
        {posts.map((p) => {
          const list = at(p.id);
          return (
            <div key={p.id} style={card}>
              <div style={sx("display:flex;justify-content:space-between;gap:8px;align-items:center")}>
                <h3 style={sx("margin:0;font-size:17px;font-weight:800")}>{p.name}</h3>
                <span style={tag(list.length ? "#EEF2F7" : "#FFE9E1", list.length ? "#3A4663" : "#A8340A")}>{list.length ? t("{n} NGƯỜI", { n: list.length }) : t("CHƯA CÓ AI")}</span>
              </div>
              <ul style={sx("list-style:none;margin:8px 0 0;padding:0")}>
                {list.map((m) => (
                  <li key={m.maNhanSu} style={sx("display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid #EEF2F7")}>
                    <span style={sx("min-width:0;font-size:14px;overflow-wrap:anywhere")}>
                      {m.hoTen ?? m.email}
                      {m.status === "INVITED" && <span style={sx("color:#7A4E00")}> · {t("chờ nhận lời")}</span>}
                      {m.khuVucTruc && <span style={sx("display:block;color:#56617A;font-size:13px")}>{m.khuVucTruc}</span>}
                    </span>
                    <button type="button" aria-label={t("Bỏ {email} khỏi {noi}", { email: m.email, noi: p.name })} disabled={a.busy} onClick={() => remove(m, p.id)} style={sx("flex:none;min-width:44px;min-height:44px;background:none;border:none;color:#A8340A;font-size:20px;cursor:pointer")}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {a.err && <div style={sx("margin-top:8px")}><Notice>{t(a.err)}</Notice></div>}
    </>
  );
}
