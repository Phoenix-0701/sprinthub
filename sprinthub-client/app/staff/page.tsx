"use client";

import { useRouter } from "next/navigation";
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiError, api, errorText } from "@/lib/api";
import { logout } from "@/lib/auth";
import type { RaceDetail } from "@/lib/races";
import { useSession, type AssignedRace } from "@/lib/session";
import { sx } from "@/lib/sx";
import RefreshAssignments from "@/components/RefreshAssignments";
import { LangSwitch, Logo } from "@/components/Brand";
import { tr, useT } from "@/lib/i18n";

/* ---------- kiểu dáng chung cho màn điện thoại ---------- */
const big = sx("display:flex;align-items:center;justify-content:center;width:100%;min-height:56px;padding:0 18px;background:#FF5A1F;color:#0F1A36;border:none;border-radius:0;font-family:var(--font-display),sans-serif;font-size:20px;font-weight:800;text-transform:uppercase;cursor:pointer");
const line = sx("display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;padding:0 18px;background:#fff;color:#0F1A36;border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer");
const field = sx("width:100%;height:52px;padding:0 14px;background:#fff;border:1.5px solid #8391A8;border-radius:0;font:inherit;font-size:18px");
const label = sx("display:block;font-weight:700;margin-bottom:6px");
const off = (s: React.CSSProperties) => ({ ...s, background: "#EEF2F7", color: "#56617A", cursor: "not-allowed" });

const TASK: Record<string, string> = { KIT_COUNTER: "Quầy race-kit", CHECKPOINT_STATION: "Trạm tính giờ" };

export default function Page() {
  const s = useSession();
  const router = useRouter();
  const { t: tx } = useT();
  const task = (k?: string | null) => tx(TASK[k ?? ""] ?? "Nhiệm vụ");
  useEffect(() => {
    if (s === null) router.replace("/dang-nhap?next=/staff");
  }, [s, router]);
  const tasks = (s?.assignedRaces ?? []).filter((a) => a.chucDanh === "STAFF");
  const races = useQueries({
    queries: tasks.map((a) => ({
      queryKey: ["public-race", a.maGiai],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<RaceDetail>(`/public/races/${a.maGiai}`, { auth: false, signal }),
    })),
  });
  const [pick, setPick] = useState(0);
  if (s === undefined) return null;
  const t = tasks[Math.min(pick, tasks.length - 1)];
  const race = races[tasks.indexOf(t)]?.data;
  return (
    <div style={sx("min-height:100dvh;background:#F8FAFC;color:#0F1A36")}>
      <header style={sx("background:#0F1A36;color:#fff;padding:14px 16px 16px;border-bottom:5px solid #FF5A1F")}>
        <div style={sx("max-width:560px;margin:0 auto")}>
          <div style={sx("display:flex;justify-content:space-between;align-items:center;gap:8px")}>
            <Logo size={22} />
            <span style={sx("display:flex;align-items:center;gap:8px")}><LangSwitch />
            <button type="button" onClick={async () => { await logout(); router.push("/"); }} style={sx("min-height:40px;padding:0 8px;background:none;border:none;color:#C3CDE0;font:inherit;font-size:14px;cursor:pointer")}>{tx("Đăng xuất")}</button></span>
          </div>
          {t ? (
            <>
              <div style={sx("margin-top:8px;font-family:var(--font-display),sans-serif;font-weight:800;font-size:28px;text-transform:uppercase;line-height:1.05")}>{task(t.loaiNhiemVu)}</div>
              <div style={sx("color:#C3CDE0;font-size:14px;margin-top:2px")}>{race?.tenGiai ?? tx("Đang tải…")}</div>
              {tasks.length > 1 && (
                <select aria-label={tx("Đổi nhiệm vụ")} value={pick} onChange={(e) => setPick(Number(e.target.value))} style={sx("margin-top:10px;width:100%;height:44px;padding:0 10px;background:#1B2A50;color:#fff;border:1px solid #3A4A73;border-radius:0;font:inherit")}>
                  {tasks.map((a, i) => <option key={`${a.maGiai}-${a.loaiNhiemVu}`} value={i}>{task(a.loaiNhiemVu)} · {races[i]?.data?.tenGiai ?? a.maGiai.slice(0, 8)}</option>)}
                </select>
              )}
            </>
          ) : <div style={sx("margin-top:8px;font-size:22px;font-weight:800")}>{tx("Công việc tại giải")}</div>}
        </div>
      </header>
      <main style={sx("max-width:560px;margin:0 auto;padding:16px 16px 48px")}>
        {!t && (
          <>
            <p style={sx("margin:8px 0 14px;color:#3A4663")}>{tx("Bạn chưa được phân công ở giải nào. Nếu vừa nhận lời mời, bấm Cập nhật phân công.")}</p>
            <RefreshAssignments />
          </>
        )}
        {t?.loaiNhiemVu === "KIT_COUNTER" && <KitCounter key={t.maGiai} task={t} race={race} />}
        {t?.loaiNhiemVu === "CHECKPOINT_STATION" && <Station key={t.maGiai} task={t} race={race} />}
        {t && !["KIT_COUNTER", "CHECKPOINT_STATION"].includes(t.loaiNhiemVu ?? "") && <p style={sx("color:#3A4663")}>{tx("Nhiệm vụ này chưa có màn hình riêng.")}</p>}
      </main>
    </div>
  );
}

/* ======================= QUẦY RACE-KIT ======================= */

type Lookup = {
  maDangKy: string; maCuLy?: string; hoTen?: string; soBib: string | null; coAo: string | null; maWave: string | null;
  giamHo: { batBuoc: boolean | null; hoTen: string | null; sdt: string | null; quanHe: string | null; kiemTraLuc: string | null };
  chip: { maChip: string; trangThai: string } | null;
  duDieuKienGanChip: boolean; coTheGanSauKhiXacMinhGiamHo: boolean; lyDoChuaTheGanChip: string[];
  duDieuKienBanGiao: boolean; lyDoChuaTheBanGiao: string[]; ttNhanRaceKit: "NOT_COLLECTED" | "RACE_KIT_COLLECTED"; banGiaoLuc: string | null;
};
const REASON: Record<string, string> = {
  RACE_OPERATIONS_CLOSED: "Giải đã kết thúc hoặc bị hủy.",
  DISTANCE_CANCELED: "Cự ly đã bị hủy.",
  DISTANCE_CLOSED: "Cự ly đã đóng.",
  WAVE_REQUIRED: "Đơn chưa được xếp vào wave.",
  WAVE_NOT_WAITING: "Wave của VĐV đã xuất phát, không phát kit hay gán chip nữa.",
  PAYMENT_REQUIRED: "Đơn chưa thanh toán.",
  APPROVAL_REQUIRED: "Đơn chưa được duyệt.",
  KIT_ALREADY_COLLECTED: "VĐV đã nhận kit.",
  AGE_UNVERIFIED: "Chưa xác định được tuổi của VĐV (hồ sơ thiếu ngày sinh).",
  GUARDIAN_INCOMPLETE: "VĐV dưới 18 tuổi nhưng thiếu thông tin người giám hộ. Báo Ban tổ chức.",
  GUARDIAN_VERIFICATION_REQUIRED: "VĐV dưới 18 tuổi: cần đối chiếu giấy tờ của người giám hộ.",
  ACTIVE_CHIP_REQUIRED: "Cần gán chip trước khi bàn giao.",
  ACTIVE_ASSIGNMENT_REQUIRED: "Bạn không còn được phân công ở quầy này.",
};
const why = (codes: string[]) => codes.map((c) => (REASON[c] ? tr(REASON[c]) : c));
/** Giờ Việt Nam HH:MM:SS từ chuỗi ISO. */
const vnTime = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(11, 19);
const now = () => {
  const d = new Date(Date.now() + 7 * 3600e3).toISOString();
  return d.slice(11, 19);
};

function KitCounter({ task, race }: { task: AssignedRace; race?: RaceDetail }) {
  const [view, setView] = useState<"scan" | "verify" | "done" | "dup" | "miss">("scan");
  const [bib, setBib] = useState("");
  const [x, setX] = useState<Lookup>();
  const [idOk, setIdOk] = useState(false);
  const [guardOk, setGuardOk] = useState(false);
  const [chip, setChip] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [served, setServed] = useState(0);
  const [cam, setCam] = useState(false);
  const { t } = useT();
  const qc = useQueryClient();

  async function find(q: { soBIB?: string; maQR?: string }) {
    setBusy(true);
    setErr("");
    try {
      const r = await api<Lookup>("/staff/race-kit/lookup", { query: { maGiai: task.maGiai, ...q } });
      setX(r);
      setIdOk(false);
      setGuardOk(false);
      setChip("");
      setReplacing(false);
      setView(r.ttNhanRaceKit === "RACE_KIT_COLLECTED" ? "dup" : "verify");
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) {
        setX(undefined);
        setBib(q.soBIB ?? bib);
        setView("miss");
        setErr(e.status === 400 ? errorText(e) : "");
      } else setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setView("scan");
    setBib("");
    setX(undefined);
    setErr("");
  }
  const dist = race?.cuLy.find((d) => d.maCuLy === x?.maCuLy);
  const guardian = !!x?.giamHo.batBuoc;
  const hasChip = !!x?.chip && x.chip.trangThai === "ASSIGNED";
  const ready = !!x && idOk && (!guardian || guardOk || !!x.giamHo.kiemTraLuc) && (hasChip ? !replacing || (chip.trim() && reason.trim()) : chip.trim());
  async function give() {
    if (!x) return;
    setBusy(true);
    setErr("");
    try {
      if (!hasChip) await api("/staff/race-kit/bind-chip", { method: "POST", body: { maDangKy: x.maDangKy, maChip: chip.trim(), ...(guardian ? { daKiemTraGiamHo: true } : {}) } });
      else if (replacing) await api("/staff/race-kit/replace-chip", { method: "PUT", body: { maDangKy: x.maDangKy, maChipMoi: chip.trim(), lyDoThayChip: reason.trim() } });
      await api("/staff/race-kit/confirm-handover", { method: "POST", body: { maDangKy: x.maDangKy } });
      setServed((n) => n + 1);
      setView("done");
      qc.invalidateQueries({ queryKey: ["kit-handovers", task.maGiai] });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div style={sx("display:flex;justify-content:flex-end;align-items:baseline;gap:6px;margin-bottom:12px;color:#3A4663")}>
        <strong style={sx("font-size:24px;color:#0F1A36;font-variant-numeric:tabular-nums")}>{served}</strong> {t("đã phát trong phiên này")}
      </div>
      {view === "scan" && (
        <>
          {cam ? <Scanner onCode={(code) => { setCam(false); find({ maQR: code }); }} onClose={() => setCam(false)} /> : (
            <button type="button" aria-label="Mở camera để quét QR của VĐV" onClick={() => setCam(true)} style={sx("display:grid;place-items:center;gap:10px;width:100%;aspect-ratio:4/3;background:#0F1A36;color:#fff;border:none;border-radius:0;font:inherit;cursor:pointer")}>
              <span aria-hidden="true" style={sx("width:46%;aspect-ratio:1;border:4px solid #FF5A1F")} />
              <span style={sx("font-weight:700;padding:0 20px;text-align:center")}>{t("Bấm để mở camera, đưa QR của VĐV vào giữa khung")}</span>
            </button>
          )}
          <form onSubmit={(e) => { e.preventDefault(); if (bib.trim()) find({ soBIB: bib.trim() }); }} style={sx("margin-top:18px")}>
            <label htmlFor="bib" style={label}>{t("Không quét được? Nhập BIB")}</label>
            <div style={sx("display:flex;gap:8px")}>
              <input id="bib" value={bib} onChange={(e) => setBib(e.target.value.toUpperCase().replace(/\s/g, "").slice(0, 12))} autoComplete="off" style={field} />
              <button type="submit" disabled={busy || !bib.trim()} style={sx("min-width:88px;min-height:52px;background:#0F1A36;color:#fff;border:none;border-radius:0;font:inherit;font-weight:800;cursor:pointer")}>{busy ? "…" : t("Tìm")}</button>
            </div>
          </form>
          {err && <p role="alert" style={sx("margin:12px 0 0;color:#A8340A;font-weight:600")}>{err}</p>}
        </>
      )}

      {view === "verify" && x && (
        <>
          <div style={sx("background:#fff;border:1px solid #DCE3EC;padding:16px")}>
            <div style={sx("font-family:var(--font-display),sans-serif;font-weight:900;font-size:56px;line-height:1")}>{x.soBib ?? "–"}</div>
            <div style={sx("font-size:22px;font-weight:800;margin-top:6px")}>{x.hoTen ?? t("VĐV")}</div>
            <div style={sx("color:#3A4663;margin-top:2px")}>{[dist?.tenCuLy, x.coAo ? t("Áo cỡ {size}", { size: x.coAo }) : null].filter(Boolean).join(" · ")}</div>
            {x.chip && <div style={sx("margin-top:6px;font-size:14px;color:#3A4663")}>{t("Chip hiện tại:")} <strong>{x.chip.maChip}</strong></div>}
          </div>
          {(!x.duDieuKienGanChip && !x.coTheGanSauKhiXacMinhGiamHo && !hasChip) || (hasChip && !x.duDieuKienBanGiao && x.lyDoChuaTheBanGiao.some((c) => c !== "ACTIVE_CHIP_REQUIRED")) ? (
            <div role="alert" style={sx("margin-top:12px;padding:14px;background:#FFE9E1;color:#A8340A")}>
              <div style={sx("font-weight:800")}>{t("Chưa phát được")}</div>
              <ul style={sx("margin:6px 0 0;padding-left:18px")}>{why([...new Set([...x.lyDoChuaTheGanChip, ...x.lyDoChuaTheBanGiao.filter((c) => c !== "ACTIVE_CHIP_REQUIRED")])]).map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          ) : (
            <>
              {guardian && !x.giamHo.kiemTraLuc && (
                <div style={sx("margin-top:12px;padding:14px;background:#FCEFC9;color:#5A3A00")}>
                  <div style={sx("font-weight:800")}>{t("VĐV dưới 18 tuổi")}</div>
                  <div style={sx("margin-top:4px")}>{t("Người giám hộ:")} {x.giamHo.hoTen ?? "–"} ({x.giamHo.quanHe ?? "–"}), {x.giamHo.sdt ?? "–"}</div>
                  <label style={sx("display:flex;gap:10px;align-items:center;margin-top:8px;min-height:44px;font-weight:700;cursor:pointer")}>
                    <input type="checkbox" checked={guardOk} onChange={(e) => setGuardOk(e.target.checked)} style={sx("width:24px;height:24px")} />
                    {t("Đã đối chiếu giấy tờ người giám hộ")}
                  </label>
                </div>
              )}
              <label style={sx("display:flex;gap:10px;align-items:center;margin-top:12px;min-height:52px;padding:0 14px;background:#fff;border:1px solid #DCE3EC;font-weight:700;cursor:pointer")}>
                <input type="checkbox" checked={idOk} onChange={(e) => setIdOk(e.target.checked)} style={sx("width:24px;height:24px")} />
                {t("Đã kiểm tra giấy tờ tùy thân")}
              </label>
              {hasChip ? (
                <div style={sx("margin-top:12px")}>
                  {!replacing ? (
                    <button type="button" onClick={() => setReplacing(true)} style={line}>{t("Chip hỏng hoặc sai? Thay chip")}</button>
                  ) : (
                    <>
                      <label htmlFor="chip" style={label}>{t("Mã chip mới")}</label>
                      <input id="chip" value={chip} onChange={(e) => setChip(e.target.value.trim())} autoComplete="off" style={field} />
                      <label data-req htmlFor="ly" style={sx("display:block;font-weight:700;margin:10px 0 6px")}>{t("Lý do thay chip")}</label>
                      <input id="ly" value={reason} onChange={(e) => setReason(e.target.value)} style={field} />
                    </>
                  )}
                </div>
              ) : (
                <div style={sx("margin-top:12px")}>
                  <label htmlFor="chip" style={label}>{t("Mã chip gán cho VĐV")}</label>
                  <input id="chip" value={chip} onChange={(e) => setChip(e.target.value.trim())} placeholder={t("Quét hoặc nhập mã trên chip")} autoComplete="off" style={field} />
                </div>
              )}
              <button type="button" disabled={!ready || busy} onClick={give} style={{ ...(ready ? big : off(big)), marginTop: 16 }}>{busy ? t("Đang lưu…") : t("Xác nhận đã phát race-kit")}</button>
            </>
          )}
          {err && <p role="alert" style={sx("margin:12px 0 0;color:#A8340A;font-weight:600")}>{err}</p>}
          <button type="button" onClick={reset} style={{ ...line, marginTop: 10 }}>{t("Hủy, về màn hình quét")}</button>
        </>
      )}

      {view === "done" && x && (
        <>
          <div role="status" style={sx("padding:20px;background:#D6F5F0;color:#00695E")}>
            <div style={sx("font-family:var(--font-display),sans-serif;font-weight:900;font-size:30px;text-transform:uppercase")}>{t("Đã phát xong")}</div>
            <p style={sx("margin:6px 0 0;color:#0F1A36")}>{chip ? t("BIB {bib} đã gán chip {chip}.", { bib: x.soBib ?? "", chip }) : t("BIB {bib} giữ chip {chip}.", { bib: x.soBib ?? "", chip: x.chip?.maChip ?? "" })} {t("VĐV sẽ nhận thông báo trong hộp thư.")}</p>
          </div>
          <button type="button" onClick={reset} style={{ ...big, marginTop: 14 }}>{t("Người tiếp theo")}</button>
        </>
      )}

      {view === "dup" && x && (
        <>
          <div role="alert" style={sx("padding:20px;background:#FFE9E1;color:#A8340A")}>
            <div style={sx("font-size:22px;font-weight:800")}>{t("BIB {bib} đã nhận kit", { bib: x.soBib ?? "" })}</div>
            <p style={sx("margin:6px 0 0;color:#0F1A36")}>{x.banGiaoLuc ? t("Đã phát lúc {time}.", { time: vnTime(x.banGiaoLuc).slice(0, 5) }) + " " : ""}{t("Không phát lần hai. Nếu VĐV khiếu nại, hãy báo Ban tổ chức.")}</p>
          </div>
          <button type="button" onClick={reset} style={{ ...big, marginTop: 14 }}>{t("Về màn hình quét")}</button>
        </>
      )}

      {view === "miss" && (
        <>
          <div role="alert" style={sx("padding:20px;background:#FCEFC9;color:#5A3A00")}>
            <div style={sx("font-size:22px;font-weight:800")}>{bib ? t("Không tìm thấy BIB {bib}", { bib }) : t("Không tìm thấy mã QR")}</div>
            <p style={sx("margin:6px 0 0;color:#0F1A36")}>{err || t("Kiểm tra lại số, hoặc nhờ VĐV mở QR trong Trang của tôi. Đơn chưa được duyệt sẽ không có BIB.")}</p>
          </div>
          <button type="button" onClick={reset} style={{ ...big, marginTop: 14 }}>{t("Thử lại")}</button>
        </>
      )}
      <KitStats maGiai={task.maGiai} onPick={(soBIB) => { window.scrollTo({ top: 0, behavior: "smooth" }); find({ soBIB }); }} />
    </>
  );
}

type Handovers = {
  tongHop: { tong: number; daPhat: number; conLai: number; homNay: number; cuaToi: number; theoCuLy: { maCuLy: string; tenCuLy: string; tong: number; daPhat: number }[] };
  page: number; limit: number; total: number;
  items: { maDangKy: string; soBib: string | null; hoTen: string | null; tenCuLy: string | null; coAo: string | null; maChip: string | null; banGiaoLuc: string | null; cuaToi: boolean; nguoiBanGiao: string | null }[];
};
const LIMIT = 20;
const h2 = sx("margin:0 0 10px;font-family:var(--font-display),sans-serif;font-weight:800;font-size:22px;text-transform:uppercase");
const seg = (on: boolean) => sx(`min-height:44px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer`);

/** API-101: tổng hợp, danh sách đã phát và chưa nhận race-kit của giải, cho nhân viên quầy. */
function KitStats({ maGiai, onPick }: { maGiai: string; onPick: (soBIB: string) => void }) {
  const { t } = useT();
  const [phamVi, setPhamVi] = useState<"today" | "all" | "pending">("today");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [maCuLy, setMaCuLy] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(text.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [text]);
  const r = useQuery({
    queryKey: ["kit-handovers", maGiai, phamVi, q, maCuLy, page],
    queryFn: ({ signal }) => api<Handovers>(`/staff/races/${maGiai}/race-kit/handovers`, { query: { phamVi, q: q || undefined, maCuLy: maCuLy || undefined, page, limit: LIMIT }, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 30000,
  });
  const d = r.data;
  const s = d?.tongHop;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.limit)) : 1;
  const stamp = (iso: string) => {
    const v = new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString();
    return phamVi === "today" ? v.slice(11, 16) : `${v.slice(8, 10)}/${v.slice(5, 7)} ${v.slice(11, 16)}`;
  };
  const tiles: [string, number | undefined, string][] = [
    ["Đã phát", s?.daPhat, "#00A896"],
    ["Còn lại", s?.conLai, "#FF5A1F"],
    ["Hôm nay", s?.homNay, "#fff"],
    ["Của tôi", s?.cuaToi, "#fff"],
  ];
  return (
    <>
      <section aria-label={t("Tiến độ phát race-kit")} style={sx("margin-top:24px;background:#0F1A36;color:#fff;padding:16px")}>
        <div style={sx("display:flex;justify-content:space-between;align-items:baseline;gap:8px")}>
          <h2 style={{ ...h2, margin: 0 }}>{t("Tiến độ phát kit")}</h2>
          {s && <span style={sx("color:#C3CDE0;font-size:14px")}>{t("{n} VĐV đủ điều kiện", { n: s.tong })}</span>}
        </div>
        {r.isError && !s ? (
          <p role="alert" style={sx("margin:10px 0 0;color:#FFB59A;font-weight:600")}>{errorText(r.error)}</p>
        ) : (
          <>
            <div style={sx("display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:12px")}>
              {tiles.map(([l, n, c]) => (
                <div key={l} style={sx("padding:8px 6px;background:#1B2A50;text-align:center")}>
                  <div style={sx(`font-family:var(--font-display),sans-serif;font-weight:900;font-size:30px;line-height:1;color:${c};font-variant-numeric:tabular-nums`)}>{n ?? "–"}</div>
                  <div style={sx("margin-top:4px;font-size:12px;color:#C3CDE0;text-transform:uppercase;font-weight:700")}>{t(l)}</div>
                </div>
              ))}
            </div>
            {s && s.theoCuLy.length > 0 && (
              <ul style={sx("list-style:none;margin:14px 0 0;padding:0;display:grid;gap:10px")}>
                {s.theoCuLy.map((c) => (
                  <li key={c.maCuLy}>
                    <div style={sx("display:flex;justify-content:space-between;font-size:14px;font-weight:700")}>
                      <span>{c.tenCuLy}</span>
                      <span style={sx("font-variant-numeric:tabular-nums;color:#C3CDE0")}>{c.daPhat}/{c.tong}</span>
                    </div>
                    <div role="progressbar" aria-label={c.tenCuLy} aria-valuemin={0} aria-valuemax={c.tong} aria-valuenow={c.daPhat} style={sx("margin-top:4px;height:8px;background:#24345E")}>
                      <div style={sx(`height:100%;width:${c.tong ? Math.round((c.daPhat / c.tong) * 100) : 0}%;background:#00A896`)} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section aria-label={t(phamVi === "pending" ? "Danh sách chưa nhận kit" : "Danh sách đã phát")} style={sx("margin-top:16px;background:#fff;border:1px solid #DCE3EC;padding:16px")}>
        <h2 style={h2}>{t(phamVi === "pending" ? "Chưa nhận kit" : "Đã phát")}{d ? ` (${d.total})` : ""}</h2>
        <div role="group" aria-label={t("Phạm vi")} style={sx("display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px")}>
          {([["today", "Hôm nay"], ["all", "Toàn giải"], ["pending", "Chưa nhận"]] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={phamVi === k} onClick={() => { setPhamVi(k); setPage(1); }} style={seg(phamVi === k)}>{t(l)}</button>
          ))}
        </div>
        <div style={sx("display:grid;grid-template-columns:1fr auto;gap:8px;margin-top:10px")}>
          <input type="search" aria-label={t("Tìm theo tên hoặc BIB")} placeholder={t("Tìm theo tên hoặc BIB")} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" style={{ ...field, height: 48, fontSize: 16 }} />
          <select aria-label={t("Cự ly")} value={maCuLy} onChange={(e) => { setMaCuLy(e.target.value); setPage(1); }} style={sx("height:48px;max-width:150px;padding:0 8px;background:#fff;border:1.5px solid #8391A8;border-radius:0;font:inherit")}>
            <option value="">{t("Mọi cự ly")}</option>
            {s?.theoCuLy.map((c) => <option key={c.maCuLy} value={c.maCuLy}>{c.tenCuLy}</option>)}
          </select>
        </div>
        {r.isError && d && <p role="alert" style={sx("margin:10px 0 0;color:#A8340A;font-weight:600")}>{errorText(r.error)}</p>}
        {!d ? (
          r.isError ? null : <p role="status" style={sx("margin:12px 0 0;color:#56617A")}>{t("Đang tải…")}</p>
        ) : d.items.length === 0 ? (
          <p style={sx("margin:12px 0 0;color:#56617A")}>{q || maCuLy ? t("Không có kết quả phù hợp.") : phamVi === "pending" ? t("Mọi VĐV đủ điều kiện đã nhận kit.") : phamVi === "today" ? t("Hôm nay chưa phát race-kit nào.") : t("Chưa phát race-kit nào.")}</p>
        ) : (
          <ul aria-busy={r.isFetching} style={sx(`list-style:none;margin:10px 0 0;padding:0;opacity:${r.isPlaceholderData ? 0.6 : 1}`)}>
            {d.items.map((o) => (
              <li key={o.maDangKy} style={sx("display:grid;grid-template-columns:64px 1fr auto;gap:10px;align-items:center;min-height:56px;padding:8px 0;border-bottom:1px solid #E2E8F0")}>
                <span style={sx("font-family:var(--font-display),sans-serif;font-weight:900;font-size:22px;font-variant-numeric:tabular-nums")}>{o.soBib ?? "–"}</span>
                <span style={sx("min-width:0")}>
                  <span style={sx("display:block;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap")}>{o.hoTen ?? t("VĐV")}</span>
                  <span style={sx("display:block;font-size:13px;color:#56617A")}>
                    {[o.tenCuLy, o.coAo ? t("Áo cỡ {size}", { size: o.coAo }) : null, o.maChip ? `Chip ${o.maChip}` : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {!o.banGiaoLuc ? (
                  <button type="button" disabled={!o.soBib} onClick={() => o.soBib && onPick(o.soBib)} aria-label={t("Phát kit cho BIB {bib}", { bib: o.soBib ?? "" })} style={{ ...line, minHeight: 44, padding: "0 12px" }}>{t("Phát kit")}</button>
                ) : (
                <span style={sx("text-align:right;font-size:13px")}>
                  <span style={sx("display:block;font-weight:700;font-variant-numeric:tabular-nums")}>{stamp(o.banGiaoLuc)}</span>
                  {o.cuaToi ? <span style={sx("display:inline-block;margin-top:2px;padding:1px 6px;background:#D6F5F0;color:#00695E;font-weight:800;font-size:11px;text-transform:uppercase")}>{t("Tôi")}</span> : o.nguoiBanGiao && <span style={sx("display:block;color:#56617A;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap")}>{o.nguoiBanGiao}</span>}
                </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {d && pages > 1 && (
          <nav aria-label={t("Phân trang")} style={sx("display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;margin-top:12px")}>
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} style={page <= 1 ? off(line) : line}>{t("Trang trước")}</button>
            <span style={sx("font-variant-numeric:tabular-nums;color:#3A4663")}>{page}/{pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} style={page >= pages ? off(line) : line}>{t("Trang sau")}</button>
          </nav>
        )}
      </section>
    </>
  );
}

/** Quét QR bằng camera nếu trình duyệt có BarcodeDetector (Chrome Android, Edge). */
function Scanner({ onCode, onClose }: { onCode: (c: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const { t } = useT();
  const [msg, setMsg] = useState("Đang mở camera…");
  useEffect(() => {
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stop = false;
    type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
    const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    (async () => {
      if (!Ctor) return setMsg("Trình duyệt này chưa hỗ trợ quét QR. Hãy nhập BIB bên dưới.");
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stop || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        setMsg("Đưa QR vào giữa khung");
        const det = new Ctor({ formats: ["qr_code"] });
        timer = setInterval(async () => {
          if (!video.current) return;
          const hit = await det.detect(video.current).catch(() => []);
          if (hit[0]?.rawValue) {
            clearInterval(timer);
            onCode(hit[0].rawValue);
          }
        }, 300);
      } catch {
        setMsg("Không mở được camera. Hãy cho phép camera hoặc nhập BIB bên dưới.");
      }
    })();
    return () => {
      stop = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);
  return (
    <div style={sx("position:relative;background:#0F1A36;aspect-ratio:4/3;overflow:hidden")}>
      <video ref={video} muted playsInline style={sx("width:100%;height:100%;object-fit:cover")} />
      <span aria-hidden="true" style={sx("position:absolute;inset:18% 27%;border:4px solid #FF5A1F")} />
      <div role="status" style={sx("position:absolute;left:0;right:0;bottom:0;padding:10px 12px;background:rgba(15,26,54,.85);color:#fff;font-weight:600;font-size:14px")}>{t(msg)}</div>
      <button type="button" onClick={onClose} style={sx("position:absolute;top:8px;right:8px;min-height:40px;padding:0 12px;background:#fff;color:#0F1A36;border:none;border-radius:0;font:inherit;font-weight:700;cursor:pointer")}>{t("Đóng")}</button>
    </div>
  );
}

/* ======================= TRẠM TÍNH GIỜ ======================= */

type Note = { id: string; maTram: string; soBibQuanSat: string; thoiDiemQuanSat: string; loaiGhiChu: "CHIP_FAILURE" | "INCIDENT"; ghiChu: string; state: "sent" | "queued"; err?: string };
const NOTE_KEY = (maGiai: string) => `sprinthub.station-notes.${maGiai}`;

const vnDay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const noteId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

function loadNotes(maGiai: string): Note[] {
  try {
    return JSON.parse(localStorage.getItem(NOTE_KEY(maGiai)) ?? "[]");
  } catch {
    return [];
  }
}

type Summary = {
  soDaQua: number; tongVDV: number; luotDocChipLa: number;
  luotDocGanNhat: { maLuotDoc: string; maChip: string; soBIB: string | null; thoiDiem: string; nguon: string; trungLap: boolean }[];
};

/** API-95: số VĐV đã qua trạm và lượt đọc gần nhất, làm mới mỗi 15 giây. */
function StationSummary({ maTram, online }: { maTram: string; online: boolean }) {
  const q = useQuery({
    queryKey: ["station-summary", maTram],
    queryFn: ({ signal }) => api<Summary>(`/staff/stations/${maTram}/summary`, { signal }),
    refetchInterval: online ? 15000 : false,
  });
  const { t } = useT();
  if (!q.data) return null;
  const s = q.data;
  return (
    <section aria-label={t("Tình hình trạm")} style={sx("margin-top:16px;background:#0F1A36;color:#fff;padding:16px")}>
      <div style={sx("display:flex;align-items:baseline;gap:8px")}>
        <span style={sx("font-family:var(--font-display),sans-serif;font-weight:900;font-size:44px;line-height:1;font-variant-numeric:tabular-nums")}>{s.soDaQua}</span>
        <span style={sx("color:#C3CDE0")}>{t("/ {n} VĐV đã qua trạm", { n: s.tongVDV })}</span>
      </div>
      {s.luotDocChipLa > 0 && <p style={sx("margin:8px 0 0;padding:8px 10px;background:#FFE9E1;color:#A8340A;font-weight:700")}>{t("{n} lượt đọc từ chip chưa gán cho VĐV nào. Ghi phiếu nếu thấy VĐV đeo chip lạ.", { n: s.luotDocChipLa })}</p>}
      {s.luotDocGanNhat.length > 0 && (
        <details style={sx("margin-top:10px")}>
          <summary style={sx("cursor:pointer;min-height:36px;font-weight:700")}>{t("Lượt đọc gần nhất ({n})", { n: s.luotDocGanNhat.length })}</summary>
          <ul style={sx("list-style:none;margin:6px 0 0;padding:0;font-size:15px;font-variant-numeric:tabular-nums")}>
            {s.luotDocGanNhat.map((x) => (
              <li key={x.maLuotDoc} style={sx("display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid #24345E")}>
                <span style={sx("font-weight:700")}>{x.soBIB ? `BIB ${x.soBIB}` : `Chip ${x.maChip}`}{x.trungLap ? ` · ${t("trùng")}` : ""}</span>
                <span style={sx("color:#C3CDE0")}>{vnTime(x.thoiDiem)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Station({ task, race }: { task: AssignedRace; race?: RaceDetail }) {
  const { t: tx } = useT();
  const stations = (race?.cuLy ?? []).flatMap((d) => d.tram.filter((t) => task.assignedCheckpointIds.includes(t.id)).map((t) => ({ id: t.id, name: `${t.name ?? tx("Trạm")}, ${d.tenCuLy}` })));
  const [maTram, setMaTram] = useState("");
  const tram = stations.find((t) => t.id === maTram) ?? stations[0];
  const [online, setOnline] = useState(true);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [bib, setBib] = useState("");
  const [at, setAt] = useState("");
  const [kind, setKind] = useState<Note["loaiGhiChu"]>("CHIP_FAILURE");
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Đọc phiếu đã ghi trên máy này (kể cả phiếu chờ gửi) sau khi trang đã chạy ở trình duyệt.
    const t = setTimeout(() => {
      setNotes(loadNotes(task.maGiai));
      setOnline(navigator.onLine);
      setLoaded(true);
    }, 0);
    return () => clearTimeout(t);
  }, [task.maGiai]);
  const save = (n: Note[]) => {
    setNotes(n);
    localStorage.setItem(NOTE_KEY(task.maGiai), JSON.stringify(n.slice(0, 200)));
  };

  async function send(n: Note): Promise<Note> {
    try {
      await api("/rfid/station-backup-note", { method: "POST", body: { maTram: n.maTram, soBibQuanSat: n.soBibQuanSat, thoiDiemQuanSat: n.thoiDiemQuanSat, loaiGhiChu: n.loaiGhiChu, ghiChu: n.ghiChu } });
      return { ...n, state: "sent", err: undefined };
    } catch (e) {
      if (e instanceof ApiError) return { ...n, state: "queued", err: errorText(e) };
      return { ...n, state: "queued", err: undefined };
    }
  }
  async function flush(list: Note[]) {
    const out: Note[] = [];
    for (const n of list) out.push(n.state === "queued" && !n.err ? await send(n) : n);
    save(out);
  }
  useEffect(() => {
    const up = () => {
      setOnline(true);
      flush(loadNotes(task.maGiai));
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.maGiai]);

  async function add() {
    if (!tram || !bib.trim()) return;
    setBusy(true);
    setErr("");
    const hhmmss = at || now();
    const day = vnDay();
    const n: Note = {
      id: noteId(), maTram: tram.id, soBibQuanSat: bib.trim(), thoiDiemQuanSat: new Date(`${day}T${hhmmss}+07:00`).toISOString(),
      loaiGhiChu: kind, ghiChu: text.trim() || (kind === "CHIP_FAILURE" ? "Chip không được đầu đọc ghi nhận, nhân viên ghi tay." : "Sự cố tại trạm."), state: "queued",
    };
    const done = await send(n);
    if (done.err) setErr(done.err);
    else {
      setBib("");
      setAt("");
      setText("");
      save([done, ...notes]);
    }
    if (done.state === "queued" && !done.err) setOnline(false);
    setBusy(false);
  }
  const queued = notes.filter((n) => n.state === "queued" && n.maTram === tram?.id);
  const sent = notes.filter((n) => n.state === "sent" && n.maTram === tram?.id);
  const fmt = vnTime;
  if (!race) return <p style={sx("color:#3A4663")}>{tx("Đang tải…")}</p>;
  if (!tram) return <p style={sx("color:#3A4663")}>{tx("Bạn chưa được giao trạm nào. Báo Ban tổ chức phân công trạm.")}</p>;
  return (
    <>
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between")}>
        {stations.length > 1 ? (
          <select aria-label={tx("Trạm")} value={tram.id} onChange={(e) => setMaTram(e.target.value)} style={sx("flex:1 1 200px;height:48px;padding:0 10px;border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;background:#fff")}>
            {stations.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        ) : <div style={sx("font-size:20px;font-weight:800")}>{tram.name}</div>}
        <span style={sx(`padding:6px 10px;font-weight:800;font-size:13px;background:${online ? "#D6F5F0" : "#FFE9E1"};color:${online ? "#00695E" : "#A8340A"}`)}>{online ? tx("TRỰC TUYẾN") : tx("MẤT KẾT NỐI")}</span>
      </div>
      {!online && <p role="status" style={sx("margin:10px 0 0;padding:10px 12px;background:#FFE9E1;color:#A8340A;font-weight:600")}>{tx("Mất kết nối. Cứ ghi dự phòng bên dưới, phiếu tự gửi khi có mạng.")}</p>}
      <StationSummary key={tram.id} maTram={tram.id} online={online} />

      <section aria-label={tx("Ghi dự phòng")} style={sx("margin-top:16px;background:#fff;border:1px solid #DCE3EC;padding:16px")}>
        <h2 style={sx("margin:0 0 4px;font-family:var(--font-display),sans-serif;font-weight:800;font-size:22px;text-transform:uppercase")}>{tx("Ghi dự phòng")}</h2>
        <p style={sx("margin:0 0 12px;font-size:14px;color:#3A4663")}>{tx("Khi thấy VĐV qua trạm mà đầu đọc không ghi nhận, hoặc có sự cố. Phiếu chuyển cho người xác minh kết quả.")}</p>
        <div role="group" aria-label={tx("Loại phiếu")} style={sx("display:grid;grid-template-columns:1fr 1fr;gap:6px")}>
          {([["CHIP_FAILURE", "Chip không đọc"], ["INCIDENT", "Sự cố khác"]] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} style={sx(`min-height:48px;background:${kind === k ? "#0F1A36" : "#fff"};color:${kind === k ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer`)}>{tx(l)}</button>
          ))}
        </div>
        <div style={sx("display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px")}>
          <div>
            <label data-req htmlFor="sbib" style={label}>{tx("Số BIB")}</label>
            <input id="sbib" value={bib} onChange={(e) => setBib(e.target.value.toUpperCase().replace(/\s/g, "").slice(0, 12))} autoComplete="off" style={field} />
          </div>
          <div>
            <label data-req htmlFor="sat" style={label}>{tx("Giờ qua trạm")}</label>
            <input id="sat" type="time" step={1} value={at} onChange={(e) => setAt(e.target.value)} style={field} />
          </div>
        </div>
        <p style={sx("margin:4px 0 0;font-size:13px;color:#56617A")}>{tx("Để trống giờ thì lấy giờ lúc bấm Ghi.")}</p>
        <label htmlFor="snote" style={sx("display:block;font-weight:700;margin:10px 0 6px")}>{tx("Ghi chú (tùy chọn)")}</label>
        <input id="snote" value={text} onChange={(e) => setText(e.target.value)} placeholder={tx("Ví dụ: chip rơi, VĐV cầm trên tay")} style={field} />
        <button type="button" disabled={!bib.trim() || busy || !loaded} onClick={add} style={{ ...(bib.trim() ? big : off(big)), marginTop: 14 }}>{busy ? tx("Đang ghi…") : tx("Ghi")}</button>
        {err && <p role="alert" style={sx("margin:10px 0 0;color:#A8340A;font-weight:600")}>{err}</p>}
        {queued.length > 0 && (
          <div style={sx("margin-top:14px;padding:12px;background:#FCEFC9")}>
            <div style={sx("display:flex;justify-content:space-between;align-items:center;gap:8px")}>
              <strong>{tx("Chờ gửi ({n})", { n: queued.length })}</strong>
              <button type="button" onClick={() => flush(notes)} style={sx("min-height:40px;padding:0 12px;background:#0F1A36;color:#fff;border:none;border-radius:0;font:inherit;font-weight:700;cursor:pointer")}>{tx("Gửi lại")}</button>
            </div>
            <ul style={sx("margin:6px 0 0;padding-left:18px")}>{queued.map((n) => <li key={n.id}>BIB {n.soBibQuanSat} · {fmt(n.thoiDiemQuanSat)}{n.err ? ` · ${n.err}` : ""}</li>)}</ul>
          </div>
        )}
      </section>

      <section aria-label={tx("Phiếu đã gửi")} style={sx("margin-top:16px")}>
        <h2 style={sx("margin:0 0 6px;font-family:var(--font-display),sans-serif;font-weight:800;font-size:22px;text-transform:uppercase")}>{tx("Đã gửi từ máy này ({n})", { n: sent.length })}</h2>
        {sent.length === 0 ? <p style={sx("margin:0;color:#56617A")}>{tx("Chưa có phiếu nào.")}</p> : (
          <ul style={sx("list-style:none;margin:0;padding:0")}>
            {sent.slice(0, 30).map((n) => (
              <li key={n.id} style={sx("display:flex;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid #E2E8F0")}>
                <span><strong>BIB {n.soBibQuanSat}</strong> <span style={sx("color:#56617A;font-size:14px")}>{n.loaiGhiChu === "CHIP_FAILURE" ? tx("chip không đọc") : tx("sự cố")}</span></span>
                <span style={sx("font-variant-numeric:tabular-nums")}>{fmt(n.thoiDiemQuanSat)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
