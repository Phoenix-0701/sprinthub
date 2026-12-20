"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, useState } from "react";
import AdminShell, { H1, area, btnD, btnL, btnN, btnO, inp, lbl, tag } from "@/components/AdminShell";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { fmtDate, fmtMoney, fmtNumber, fmtTime } from "@/lib/format";
import { useOrgRace, type OrgRaceDetail, type Page } from "@/lib/organizer";
import { activeDistances, sortDistances } from "@/lib/races";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

type Pay = "UNPAID" | "PAYMENT_PENDING" | "PAID" | "REFUNDED" | "CANCELED" | "PAYMENT_REJECTED" | "PAID_WAITLIST_OR_REFUND" | "PARTIALLY_REFUNDED" | "OVERPAID";
type Approval = "PENDING" | "APPROVED" | "REJECTED" | "CANCELED";
type Row = { maDangKy: string; soBib: string | null; ttThanhToan: Pay; ttDuyet: Approval; ttNhanRaceKit: "NOT_COLLECTED" | "RACE_KIT_COLLECTED"; createdAt: string; maCuLy?: string; hoTen?: string };
type Tx = {
  id: string; amount: string; currency: string; status: string; transactionTime: string;
  manualBankTransfer: { ghiChu: string | null; nguoiDoiSoat: string | null; doiSoatLuc: string | null; anhBienLai: string | null } | null;
  refunds: { id: string; status: string; amount: string; reason: string; reasonDetail: string | null }[];
};
type Detail = {
  maDangKy: string; maCuLy: string; tenCuLy?: string;
  vanDongVien?: { user: { fullName: string; email: string; phone: string | null; dateOfBirth: string | null; gender: string | null }; club: string | null };
  snapshot: { soTien: string | null; tienTe: string; gioiTinh: string | null; tuoiNgayDua: number | null; tenNhom: string | null };
  giamHo: { hoTen: string | null; sdt: string | null; quanHe: string | null };
  coAo: string | null; soBib: string | null; maWave: string | null;
  chip: { chipId: string } | null;
  lichSuBib: { id: string; reason: string; changedAt: string; oldBibNumber: string | null; newBibNumber: string }[];
  ttThanhToan: Pay; ttDuyet: Approval; ttNhanRaceKit: string; banGiaoLuc: string | null;
  giaoDich: Tx[];
};
type Recon = { maGiaoDich: string; maDangKy: string; maCuLy: string; type: string; lyDoHoan: string | null; soTien: string; daHoan: string; conLai: string; soTienCongBao: string | null; ttGiaoDich: string };

export const PAY_LOOK: Record<string, [string, string, string]> = {
  UNPAID: ["CHƯA THANH TOÁN", "#EEF2F7", "#3A4663"], PAYMENT_PENDING: ["CHỜ ĐỐI SOÁT", "#FCEFC9", "#7A4E00"], PAID: ["ĐÃ THANH TOÁN", "#E2EAFB", "#123F8C"],
  REFUNDED: ["ĐÃ HOÀN TIỀN", "#EEF2F7", "#3A4663"], CANCELED: ["ĐÃ HỦY", "#EEF2F7", "#3A4663"], PAYMENT_REJECTED: ["BIÊN LAI BỊ TỪ CHỐI", "#FFE9E1", "#A8340A"],
  PAID_WAITLIST_OR_REFUND: ["CHỜ SUẤT HOẶC HOÀN", "#FCEFC9", "#7A4E00"], PARTIALLY_REFUNDED: ["HOÀN MỘT PHẦN", "#FCEFC9", "#7A4E00"], OVERPAID: ["THU DƯ", "#FCEFC9", "#7A4E00"],
};
const APPROVAL_LOOK: Record<string, [string, string, string]> = {
  PENDING: ["CHỜ DUYỆT", "#FCEFC9", "#7A4E00"], APPROVED: ["ĐÃ DUYỆT", "#D6F5F0", "#00695E"], REJECTED: ["TỪ CHỐI", "#FFE9E1", "#A8340A"], CANCELED: ["ĐÃ HỦY", "#EEF2F7", "#3A4663"],
};
const RECON_LOOK: Record<string, string> = {
  MANUAL_PENDING: "Biên lai chờ đối soát", AMOUNT_MISMATCH: "Sai số tiền", OVERPAID: "Thu dư, cần hoàn", LATE_PAID_HOLD: "Trả sau hạn hoặc hết suất", REFUND_PENDING: "Cần hoàn tiền",
};
const REFUND_REASON: Record<string, string> = {
  LATE_PAYMENT_NO_CAPACITY: "trả tiền khi đã hết suất", LATE_PAYMENT_REGISTRATION_LOCKED: "trả tiền sau khi khóa đăng ký", OVERPAYMENT: "chuyển dư",
  REGISTRATION_REJECTED: "đơn bị từ chối", RACE_CANCELED: "giải bị hủy", DISTANCE_CANCELED: "cự ly bị hủy", ORDER_CANCELED: "đơn bị hủy", OTHER: "lý do khác",
};

const TABS = [
  ["cho", "Chờ duyệt", { ttDuyet: "PENDING" }],
  ["duyet", "Đã duyệt", { ttDuyet: "APPROVED" }],
  ["kit", "Đã nhận kit", { ttNhanRaceKit: "RACE_KIT_COLLECTED" }],
  ["tuchoi", "Từ chối", { ttDuyet: "REJECTED" }],
  ["tatca", "Tất cả", {}],
] as const;
const LIMIT = 30;

export default function Page() {
  return (
    <Suspense>
      <Registrations />
    </Suspense>
  );
}

function Registrations() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const race = useOrgRace(maGiai);
  return (
    <AdminShell maGiai={maGiai} active="reg">
      {race.isPending && <RowSkeleton n={4} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {race.data && <Body key={maGiai} r={race.data} />}
    </AdminShell>
  );
}

function Body({ r }: { r: OrgRaceDetail }) {
  const { t } = useT();
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") ?? "cho";
  const [q, setQ] = useState("");
  const [kw, setKw] = useState("");
  const [dist, setDist] = useState("");
  const [pay, setPay] = useState("");
  const [page, setPage] = useState(1);
  const [sel, setSelRaw] = useState<string | null>(null);
  // Trên điện thoại hồ sơ nằm dưới danh sách: cuộn tới khi chọn một đơn.
  const setSel = (id: string | null) => {
    setSelRaw(id);
    if (id && window.innerWidth < 900) requestAnimationFrame(() => document.getElementById("ho-so-dk")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const [picked, setPicked] = useState<string[]>([]);
  const dists = sortDistances(activeDistances(r.cuLy));
  const distName = (id?: string) => r.cuLy.find((d) => d.maCuLy === id)?.tenCuLy ?? "";
  const base = `/organizer/races/${r.maGiai}/registrations`;

  useEffect(() => {
    const id = setTimeout(() => { setKw(q.trim()); setPage(1); setPicked([]); }, 350);
    return () => clearTimeout(id);
  }, [q]);
  // Đổi bộ lọc thì về trang 1 và bỏ chọn (điều chỉnh state ngay khi render, không cần effect).
  const filterKey = `${tab}|${dist}|${pay}`;
  const [lastFilter, setLastFilter] = useState(filterKey);
  if (lastFilter !== filterKey) {
    setLastFilter(filterKey);
    setPage(1);
    setPicked([]);
  }

  const counts = useQueries({
    queries: TABS.map(([k, , f]) => ({
      queryKey: ["org-regs", r.maGiai, "count", k],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<Page<Row>>(base, { query: { ...f, limit: 1 }, signal }),
    })),
  });
  const [reconPage, setReconPage] = useState(1);
  const recon = useQuery({
    queryKey: ["org-regs", r.maGiai, "recon", reconPage],
    queryFn: ({ signal }) => api<Page<Recon>>(`/organizer/races/${r.maGiai}/payments/pending-reconciliation`, { query: { page: reconPage, limit: 100 }, signal }),
  });
  // Duyệt dòng cuối trang cuối sẽ làm số trang giảm. Lùi về trang còn dữ liệu.
  if (recon.isSuccess && !recon.isFetching) {
    const lastPage = Math.max(1, Math.ceil(recon.data.total / recon.data.limit));
    if (reconPage > lastPage) setReconPage(lastPage);
  }
  const filter = TABS.find((x) => x[0] === tab)?.[2] ?? {};
  const list = useQuery({
    queryKey: ["org-regs", r.maGiai, "list", tab, kw, dist, pay, page],
    enabled: tab !== "doisoat",
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<Page<Row>>(base, { query: { ...filter, keyword: kw, maCuLy: dist, ttThanhToan: pay, page, limit: LIMIT }, signal }),
  });
  const go = (k: string) => router.replace(`/quan-ly/giai/${r.maGiai}/dang-ky?tab=${k}`, { scroll: false });
  const rows = list.data?.items ?? [];
  const approvable = rows.filter((x) => x.ttDuyet === "PENDING" && x.ttThanhToan === "PAID");

  return (
    <>
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px 24px")}>
        <div>
          <h1 style={H1}>{t("Đăng ký và BIB")}</h1>
          <p style={sx("margin:4px 0 0;color:#56617A")}>{r.tenGiai} · {t("{n} đơn", { n: fmtNumber(counts[4].data?.total ?? 0) })}</p>
        </div>
      </div>

      <div role="tablist" aria-label={t("Lọc theo trạng thái")} style={sx("display:flex;flex-wrap:wrap;gap:4px;margin-top:20px;border-bottom:2px solid #0F1A36")}>
        {[...TABS.map(([k, label], i) => [k, label, counts[i].data?.total] as const), ["doisoat", "Đối soát tiền", recon.data?.total] as const].map(([k, label, n]) => {
          const on = k === tab;
          return (
            <button key={k} role="tab" type="button" aria-selected={on} onClick={() => go(k)}
              style={sx(`display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;background:${on ? "#0F1A36" : "transparent"};color:${on ? "#fff" : "#0F1A36"};border:none;border-radius:0;font:inherit;font-weight:${on ? 700 : 500};cursor:pointer`)}>
              {t(label)}
              {n !== undefined && <span style={sx(`padding:1px 7px;background:${on ? "#FF5A1F" : k === "doisoat" && n ? "#FF5A1F" : "#EEF2F7"};color:#0F1A36;font-size:13px;font-weight:700`)}>{fmtNumber(n)}</span>}
            </button>
          );
        })}
      </div>

      <div style={sx("display:flex;flex-wrap:wrap;gap:24px 32px;margin-top:20px;align-items:flex-start")}>
        <div style={sx("flex:999 1 520px;min-width:0")}>
          {tab === "doisoat" ? (
            <>
              <ReconList q={recon} distName={distName} open={setSel} sel={sel} />
              {recon.data && recon.data.total > recon.data.limit && (
                <Pagination data={recon.data} onPage={(p) => { setSel(null); setReconPage(p); }} />
              )}
            </>
          ) : (
            <>
              <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
                <input type="search" aria-label={t("Tìm theo tên hoặc BIB")} placeholder={t("Tìm tên VĐV hoặc số BIB")} value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inp(), flex: "2 1 220px", width: "auto" }} />
                <select aria-label={t("Cự ly")} value={dist} onChange={(e) => setDist(e.target.value)} style={{ ...inp(), flex: "1 1 120px", width: "auto" }}>
                  <option value="">{t("Mọi cự ly")}</option>
                  {dists.map((d) => <option key={d.maCuLy} value={d.maCuLy}>{d.tenCuLy}</option>)}
                </select>
                <select aria-label={t("Thanh toán")} value={pay} onChange={(e) => setPay(e.target.value)} style={{ ...inp(), flex: "1 1 160px", width: "auto" }}>
                  <option value="">{t("Mọi trạng thái tiền")}</option>
                  {Object.entries(PAY_LOOK).filter(([k]) => k !== "OVERPAID").map(([k, v]) => { const s = t(v[0]); return <option key={k} value={k}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>; })}
                </select>
              </div>
              {tab === "cho" && approvable.length > 0 && (
                <BulkBar r={r} rows={approvable} picked={picked} setPicked={setPicked} />
              )}
              {list.isPending && <div style={sx("margin-top:16px")}><RowSkeleton n={5} /></div>}
              {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
              {list.data && rows.length === 0 && <p style={sx("margin:24px 0;color:#56617A")}>{t("Không có đơn nào khớp bộ lọc.")}</p>}
              {rows.length > 0 && (
                <ul style={sx(`list-style:none;margin:12px 0 0;padding:0;border-top:1px solid #CBD5E1;opacity:${list.isFetching ? 0.6 : 1}`)}>
                  {rows.map((x) => {
                    const canPick = x.ttDuyet === "PENDING" && x.ttThanhToan === "PAID";
                    const on = sel === x.maDangKy;
                    const p = PAY_LOOK[x.ttThanhToan] ?? [x.ttThanhToan, "#EEF2F7", "#3A4663"];
                    const a = x.ttNhanRaceKit === "RACE_KIT_COLLECTED" ? ["ĐÃ NHẬN KIT", "#0F1A36", "#fff"] : APPROVAL_LOOK[x.ttDuyet];
                    return (
                      <li key={x.maDangKy} className="admin-row" style={sx(`display:flex;align-items:center;gap:10px;padding:6px 8px;border-bottom:1px solid #EEF2F7;background:${on ? "#FFF4EE" : "transparent"};box-shadow:${on ? "inset 4px 0 0 #FF5A1F" : "none"}`)}>
                        {tab === "cho" && (
                          <input type="checkbox" aria-label={t("Chọn {ten}", { ten: x.hoTen ?? x.maDangKy })} disabled={!canPick} checked={picked.includes(x.maDangKy)}
                            onChange={(e) => setPicked(e.target.checked ? [...picked, x.maDangKy] : picked.filter((id) => id !== x.maDangKy))}
                            style={sx(`flex:none;width:20px;height:20px;accent-color:#0F1A36;opacity:${canPick ? 1 : 0.3}`)} />
                        )}
                        <button type="button" onClick={() => setSel(x.maDangKy)} aria-pressed={on}
                          style={sx("flex:1 1 auto;min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-height:52px;padding:4px 0;background:none;border:none;font:inherit;color:#0F1A36;text-align:left;cursor:pointer")}>
                          <span style={sx("flex:1 1 180px;min-width:0")}>
                            <span style={sx("display:block;font-weight:700")}>{x.hoTen ?? t("VĐV")}</span>
                            <span style={sx("display:block;font-size:13px;color:#56617A")}>{distName(x.maCuLy)} · {t("đăng ký {ngay}", { ngay: fmtDate(x.createdAt) })}</span>
                          </span>
                          <span style={sx("flex:none;min-width:64px;font-weight:800;font-variant-numeric:tabular-nums")}>{x.soBib ?? "–"}</span>
                          <span style={sx("flex:none;display:flex;flex-wrap:wrap;gap:4px")}>
                            <span style={tag(p[1], p[2])}>{t(p[0])}</span>
                            <span style={tag(a[1], a[2])}>{t(a[0])}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {list.data && list.data.total > LIMIT && (
                <Pagination data={{ ...list.data, page }} onPage={setPage} />
              )}
            </>
          )}
        </div>
        <aside id="ho-so-dk" aria-label={t("Hồ sơ đăng ký")} style={sx("flex:1 1 340px;min-width:0;position:sticky;top:16px")}>
          {sel ? <DetailPanel key={sel} r={r} id={sel} onClose={() => setSel(null)} /> : (
            <div style={sx("padding:20px;background:#fff;border:1px dashed #8391A8;color:#56617A")}>{t("Chọn một đơn để xem hồ sơ, biên lai, duyệt hoặc đổi BIB.")}</div>
          )}
        </aside>
      </div>
    </>
  );
}

function useInvalidate(maGiai: string) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["org-regs", maGiai] });
    qc.invalidateQueries({ queryKey: ["org-reg"] });
    qc.invalidateQueries({ queryKey: ["org-regs-count", maGiai] });
    qc.invalidateQueries({ queryKey: ["org-recon-count", maGiai] });
  };
}

function BulkBar({ r, rows, picked, setPicked }: { r: OrgRaceDetail; rows: Row[]; picked: string[]; setPicked: (v: string[]) => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const inval = useInvalidate(r.maGiai);
  const all = rows.every((x) => picked.includes(x.maDangKy));
  async function approve() {
    setBusy(true);
    setMsg("");
    let ok = 0;
    const fails: string[] = [];
    for (const id of picked) {
      // Cự ly chỉ có một wave thì xếp luôn, để quầy race-kit không báo "chưa xếp wave".
      const waves = r.cuLy.find((d) => d.maCuLy === rows.find((x) => x.maDangKy === id)?.maCuLy)?.wave ?? [];
      try {
        await api(`/organizer/registrations/${id}/approve`, { method: "POST", body: waves.length === 1 ? { maWave: waves[0].id } : {} });
        ok++;
      } catch (e) {
        fails.push(errorText(e));
      }
    }
    setBusy(false);
    setPicked([]);
    setMsg(t("Đã duyệt và cấp BIB cho {n} đơn.", { n: ok }) + (fails.length ? ` ${t("{n} đơn lỗi: {loi}", { n: fails.length, loi: fails[0] })}` : ""));
    inval();
  }
  return (
    <div style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:12px;padding:8px 12px;background:#EEF2F7")}>
      <label style={sx("display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;font-weight:600")}>
        <input type="checkbox" checked={all} onChange={() => setPicked(all ? [] : rows.map((x) => x.maDangKy))} style={sx("width:20px;height:20px;accent-color:#0F1A36")} />
        {t("Chọn {n} đơn đã thanh toán trên trang này", { n: rows.length })}
      </label>
      <button type="button" disabled={!picked.length || busy} onClick={approve} style={{ ...btnO, opacity: picked.length ? 1 : 0.45 }}>
        {busy ? t("Đang duyệt…") : `${t("Duyệt và cấp BIB")} (${picked.length})`}
      </button>
      {msg && <span role="status" style={sx("flex-basis:100%;font-weight:600;color:#00695E")}>{msg}</span>}
    </div>
  );
}

function Pagination({ data: { page, limit, total }, onPage }: { data: Pick<Page<unknown>, "page" | "limit" | "total">; onPage: (page: number) => void }) {
  const { t } = useT();
  const last = Math.ceil(total / limit);
  return (
    <nav style={sx("display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px")}>
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} style={{ ...btnL, opacity: page <= 1 ? 0.4 : 1 }}>← {t("Trước")}</button>
      <span style={sx("color:#56617A")}>{t("Trang {n} / {tong}", { n: page, tong: last })}</span>
      <button type="button" disabled={page >= last} onClick={() => onPage(page + 1)} style={{ ...btnL, opacity: page >= last ? 0.4 : 1 }}>{t("Sau")} →</button>
    </nav>
  );
}

function ReconList({ q, distName, open, sel }: { q: ReturnType<typeof useQuery<Page<Recon>>>; distName: (id?: string) => string; open: (id: string) => void; sel: string | null }) {
  const { t } = useT();
  if (q.isPending) return <RowSkeleton n={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data.items;
  if (!items.length) return <p style={sx("margin:8px 0;color:#56617A")}>{t("Không có giao dịch nào cần xử lý. Biên lai chuyển khoản mới sẽ hiện ở đây.")}</p>;
  return (
    <>
      <p style={sx("margin:0 0 10px;color:#56617A;font-size:14px")}>{t("Biên lai chuyển khoản cần xác nhận và các khoản cần hoàn cho VĐV. Hệ thống không tự chuyển tiền: khoản hoàn làm ngoài hệ thống.")}</p>
      <ul style={sx("list-style:none;margin:0;padding:0;border-top:1px solid #CBD5E1")}>
        {items.map((x) => {
          const on = sel === x.maDangKy;
          const urgent = x.type === "MANUAL_PENDING" || x.type === "AMOUNT_MISMATCH";
          return (
            <li key={x.maGiaoDich} style={sx(`border-bottom:1px solid #EEF2F7;background:${on ? "#FFF4EE" : "transparent"};box-shadow:${on ? "inset 4px 0 0 #FF5A1F" : "none"}`)}>
              <button type="button" onClick={() => open(x.maDangKy)} className="admin-row"
                style={sx("width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-height:56px;padding:6px 8px;background:none;border:none;font:inherit;color:#0F1A36;text-align:left;cursor:pointer")}>
                <span style={sx("flex:1 1 200px;min-width:0")}>
                  <span style={sx("display:block;font-weight:700")}>{RECON_LOOK[x.type] ? t(RECON_LOOK[x.type]) : x.type}</span>
                  <span style={sx("display:block;font-size:13px;color:#56617A")}>
                    {distName(x.maCuLy)} · {t("mã đơn {ma}", { ma: x.maDangKy.slice(0, 8) })}{x.lyDoHoan ? ` · ${REFUND_REASON[x.lyDoHoan] ? t(REFUND_REASON[x.lyDoHoan]) : x.lyDoHoan}` : ""}
                    {x.soTienCongBao ? ` · ${t("cổng báo {tien}", { tien: fmtMoney(x.soTienCongBao) })}` : ""}
                  </span>
                </span>
                <span style={sx("flex:none;text-align:right")}>
                  <span style={sx("display:block;font-weight:800")}>{fmtMoney(x.soTien)}</span>
                  {Number(x.daHoan) > 0 && <span style={sx("display:block;font-size:13px;color:#56617A")}>{t("đã hoàn {tien}", { tien: fmtMoney(x.daHoan) })}</span>}
                </span>
                <span style={tag(urgent ? "#FF5A1F" : "#FCEFC9", urgent ? "#0F1A36" : "#7A4E00")}>{t(urgent ? "CẦN XÁC NHẬN" : "CẦN HOÀN")}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function DetailPanel({ r, id, onClose }: { r: OrgRaceDetail; id: string; onClose: () => void }) {
  const { t } = useT();
  const d = useQuery({ queryKey: ["org-reg", id], queryFn: ({ signal }) => api<Detail>(`/organizer/registrations/${id}`, { signal }) });
  const box = sx("background:#fff;border:1px solid #CBD5E1;padding:18px");
  if (d.isPending) return <div style={box}><RowSkeleton n={3} /></div>;
  if (d.isError) return <div style={box}><ErrorState error={d.error} onRetry={() => d.refetch()} /></div>;
  const x = d.data;
  const u = x.vanDongVien?.user;
  const dist = r.cuLy.find((c) => c.maCuLy === x.maCuLy);
  const wave = dist?.wave.find((w) => w.id === x.maWave);
  const p = PAY_LOOK[x.ttThanhToan] ?? [x.ttThanhToan, "#EEF2F7", "#3A4663"];
  const a = APPROVAL_LOOK[x.ttDuyet];
  const row = (k: string, v: React.ReactNode) => v ? (
    <div style={sx("display:flex;gap:12px;padding:6px 0;border-top:1px solid #EEF2F7;font-size:14px")}>
      <dt style={sx("flex:0 0 112px;color:#56617A")}>{t(k)}</dt><dd style={sx("margin:0;font-weight:600;min-width:0;overflow-wrap:anywhere")}>{v}</dd>
    </div>
  ) : null;
  return (
    <div style={box}>
      <div style={sx("display:flex;justify-content:space-between;gap:8px;align-items:flex-start")}>
        <div style={sx("min-width:0")}>
          <h2 style={sx("margin:0;font-size:21px;font-weight:800;line-height:1.2")}>{u?.fullName ?? t("VĐV")}</h2>
          <p style={sx("margin:2px 0 0;font-size:14px;color:#56617A")}>{x.tenCuLy ?? dist?.tenCuLy}{x.snapshot.tenNhom ? ` · ${x.snapshot.tenNhom}` : ""}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t("Đóng hồ sơ")} style={sx("flex:none;min-width:44px;min-height:44px;background:none;border:none;font-size:22px;cursor:pointer;color:#0F1A36")}>×</button>
      </div>
      <div style={sx("display:flex;flex-wrap:wrap;gap:6px;margin:10px 0")}>
        <span style={tag(p[1], p[2])}>{t(p[0])}</span><span style={tag(a[1], a[2])}>{t(a[0])}</span>
        {x.ttNhanRaceKit === "RACE_KIT_COLLECTED" && <span style={tag("#0F1A36", "#fff")}>{t("ĐÃ NHẬN KIT")}</span>}
      </div>
      <dl style={sx("margin:0")}>
        {row("BIB", x.soBib ? <span style={sx("font-size:18px;font-weight:800")}>{x.soBib}</span> : t("Chưa cấp"))}
        {row("Wave", wave ? `${wave.name}${wave.scheduledStartTime ? `, ${fmtTime(wave.scheduledStartTime)}` : ""}` : x.soBib ? t("Chưa xếp") : "")}
        {row("Email", u?.email)}
        {row("Điện thoại", u?.phone)}
        {row("Tuổi ngày đua", x.snapshot.tuoiNgayDua != null ? `${x.snapshot.tuoiNgayDua}` : "")}
        {row("Cỡ áo", x.coAo)}
        {row("Câu lạc bộ", x.vanDongVien?.club)}
        {row("Người giám hộ", x.giamHo.hoTen ? `${x.giamHo.hoTen}${x.giamHo.quanHe ? ` (${x.giamHo.quanHe})` : ""}${x.giamHo.sdt ? `, ${x.giamHo.sdt}` : ""}` : "")}
        {row("Lệ phí", x.snapshot.soTien ? fmtMoney(x.snapshot.soTien) : "")}
        {row("Chip", x.chip?.chipId)}
        {row("Nhận kit lúc", x.banGiaoLuc ? `${fmtTime(x.banGiaoLuc)} ${fmtDate(x.banGiaoLuc)}` : "")}
      </dl>
      {x.giaoDich.map((g) => <TxBox key={g.id} r={r} t={g} />)}
      <Actions r={r} x={x} />
      {x.lichSuBib.length > 0 && (
        <div style={sx("margin-top:16px")}>
          <h3 style={sx("margin:0 0 6px;font-size:16px;font-weight:700")}>{t("Lịch sử đổi BIB")}</h3>
          <ul style={sx("margin:0;padding-left:18px;font-size:14px")}>
            {x.lichSuBib.map((h) => <li key={h.id}>{fmtDate(h.changedAt)}: {h.oldBibNumber ?? "–"} → {h.newBibNumber}. {h.reason}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function TxBox({ r, t: tx }: { r: OrgRaceDetail; t: Tx }) {
  const { t } = useT();
  const m = tx.manualBankTransfer;
  const [why, setWhy] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const inval = useInvalidate(r.maGiai);
  const pending = tx.status === "PAYMENT_PENDING" && !!m;
  async function decide(isValid: boolean) {
    if (!isValid && !why.trim()) return setErr("Ghi lý do để VĐV biết cần gửi lại gì.");
    setBusy(true);
    setErr("");
    try {
      await api(`/organizer/payments/${tx.id}/reconcile`, { method: "PATCH", body: isValid ? { isValid } : { isValid, lyDo: why.trim() } });
      inval();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const isImg = m?.anhBienLai?.startsWith("data:image") || /\.(png|jpe?g|webp|gif)$/i.test(m?.anhBienLai ?? "");
  return (
    <div style={sx(`margin-top:14px;padding:12px;background:${pending ? "#FFF8E6" : "#F4F6FA"};border-left:4px solid ${pending ? "#FF5A1F" : "#CBD5E1"}`)}>
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;font-size:14px")}>
        <strong>{t(m ? "Chuyển khoản" : "Giao dịch trực tuyến")} · {fmtMoney(tx.amount)}</strong>
        <span style={sx("color:#56617A")}>{fmtDate(tx.transactionTime)}</span>
      </div>
      {m?.ghiChu && <p style={sx("margin:4px 0 0;font-size:14px")}>{t("Nội dung: {nd}", { nd: m.ghiChu })}</p>}
      {m?.anhBienLai && (isImg ? (
        <a href={m.anhBienLai} target="_blank" rel="noreferrer" style={sx("display:block;margin-top:8px")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={m.anhBienLai} alt={t("Ảnh biên lai chuyển khoản")} style={sx("display:block;max-width:100%;max-height:260px;border:1px solid #CBD5E1;background:#fff;image-rendering:auto")} />
        </a>
      ) : <a href={m.anhBienLai} target="_blank" rel="noreferrer" style={sx("display:inline-block;margin-top:8px;font-weight:600;color:#0F1A36")}>{t("Mở biên lai")}</a>)}
      {m?.doiSoatLuc && <p style={sx("margin:6px 0 0;font-size:13px;color:#56617A")}>{t("Đã đối soát {luc}", { luc: `${fmtTime(m.doiSoatLuc)} ${fmtDate(m.doiSoatLuc)}` })}</p>}
      {tx.refunds.map((f) => <p key={f.id} style={sx("margin:6px 0 0;font-size:13px;color:#7A4E00")}>{t("Hoàn {tien} vì {ly}: {tt}", { tien: fmtMoney(f.amount), ly: REFUND_REASON[f.reason] ? t(REFUND_REASON[f.reason]) : f.reason, tt: t(f.status === "SUCCEEDED" ? "đã hoàn" : "chưa hoàn") })}</p>)}
      {pending && (
        <div style={sx("margin-top:10px")}>
          {!asking ? (
            <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
              <button type="button" disabled={busy} onClick={() => decide(true)} style={btnN}>{t("Biên lai hợp lệ")}</button>
              <button type="button" disabled={busy} onClick={() => setAsking(true)} style={btnD}>{t("Không hợp lệ")}</button>
            </div>
          ) : (
            <div>
              <label data-req htmlFor={`why-${tx.id}`} style={lbl}>{t("Lý do (gửi cho VĐV)")}</label>
              <textarea id={`why-${tx.id}`} rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={t("Ví dụ: biên lai mờ, không đọc được số tiền")} style={area()} />
              <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:8px")}>
                <button type="button" disabled={busy} onClick={() => decide(false)} style={{ ...btnD, background: "#A8340A", color: "#fff" }}>{t("Báo không hợp lệ")}</button>
                <button type="button" onClick={() => { setAsking(false); setWhy(""); }} style={btnL}>{t("Thôi")}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {err && <div style={sx("margin-top:8px")}><Notice>{t(err)}</Notice></div>}
    </div>
  );
}

function Actions({ r, x }: { r: OrgRaceDetail; x: Detail }) {
  const { t } = useT();
  const dist = r.cuLy.find((c) => c.maCuLy === x.maCuLy);
  // /organizer/races trả trạng thái wave gốc (SCHEDULED), API vận hành trả WAITING.
  const waves = (dist?.wave ?? []).filter((w) => ["SCHEDULED", "WAITING", "READY"].includes(w.status));
  const [mode, setMode] = useState<"" | "reject" | "bib">("");
  const [wave, setWave] = useState("");
  const [why, setWhy] = useState("");
  const [bib, setBib] = useState(x.soBib ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const inval = useInvalidate(r.maGiai);
  const canApprove = x.ttDuyet === "PENDING" && x.ttThanhToan === "PAID";
  const canReject = x.ttDuyet === "PENDING";
  const canBib = x.ttDuyet === "APPROVED" && !["RUNNING", "FINISHED", "CANCELLED"].includes(r.status);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setErr("");
    setOk("");
    try {
      await fn();
      setOk(done);
      setMode("");
      inval();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!canApprove && !canReject && !canBib) return null;
  return (
    <div style={sx("margin-top:16px;padding-top:14px;border-top:1px solid #CBD5E1")}>
      {x.ttDuyet === "PENDING" && x.ttThanhToan !== "PAID" && (
        <p style={sx("margin:0 0 10px;font-size:14px;color:#7A4E00")}>{t("Đơn chưa thanh toán xong nên chưa duyệt được.")} {x.ttThanhToan === "PAYMENT_PENDING" ? t("Xác nhận biên lai ở trên trước.") : ""}</p>
      )}
      {canApprove && mode === "" && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end")}>
          {waves.length > 0 && (
            <div style={sx("flex:1 1 160px")}>
              <label htmlFor="duyet-wave" style={lbl}>{t("Xếp vào wave")}</label>
              <select id="duyet-wave" value={wave} onChange={(e) => setWave(e.target.value)} style={inp()}>
                <option value="">{t("Để sau")}</option>
                {waves.map((w) => <option key={w.id} value={w.id}>{w.name}{w.scheduledStartTime ? `, ${fmtTime(w.scheduledStartTime)}` : ""}</option>)}
              </select>
            </div>
          )}
          <button type="button" disabled={busy} onClick={() => run(() => api(`/organizer/registrations/${x.maDangKy}/approve`, { method: "POST", body: wave ? { maWave: wave } : {} }), t("Đã duyệt và cấp BIB."))} style={btnO}>
            {t(busy ? "Đang duyệt…" : "Duyệt và cấp BIB")}
          </button>
        </div>
      )}
      {mode === "" && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:8px")}>
          {canBib && <button type="button" onClick={() => setMode("bib")} style={btnL}>{t("Đổi BIB hoặc wave")}</button>}
          {canReject && <button type="button" onClick={() => setMode("reject")} style={btnD}>{t("Từ chối hồ sơ")}</button>}
        </div>
      )}
      {mode === "reject" && (
        <div>
          <label data-req htmlFor="ly-do-tu-choi" style={lbl}>{t("Lý do từ chối (gửi cho VĐV)")}</label>
          <textarea id="ly-do-tu-choi" rows={3} value={why} onChange={(e) => setWhy(e.target.value)} style={area()} />
          <p style={sx("margin:4px 0 0;font-size:13px;color:#56617A")}>{t("Nếu VĐV đã trả tiền, hệ thống tạo yêu cầu hoàn tiền.")}</p>
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:8px")}>
            <button type="button" disabled={busy || !why.trim()} onClick={() => run(() => api(`/organizer/registrations/${x.maDangKy}/reject`, { method: "POST", body: { lyDoTuChoi: why.trim() } }), t("Đã từ chối hồ sơ."))} style={{ ...btnD, background: "#A8340A", color: "#fff", opacity: why.trim() ? 1 : 0.45 }}>{t("Xác nhận từ chối")}</button>
            <button type="button" onClick={() => setMode("")} style={btnL}>{t("Thôi")}</button>
          </div>
        </div>
      )}
      {mode === "bib" && (
        <div style={sx("display:grid;gap:10px")}>
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
            <div style={sx("flex:1 1 120px")}>
              <label data-req htmlFor="bib-moi" style={lbl}>{t("BIB mới")}</label>
              <input id="bib-moi" value={bib} onChange={(e) => setBib(e.target.value)} style={inp()} />
            </div>
            <div style={sx("flex:1 1 160px")}>
              <label htmlFor="wave-moi" style={lbl}>Wave</label>
              <select id="wave-moi" value={wave} onChange={(e) => setWave(e.target.value)} style={inp()}>
                <option value="">{t("Giữ nguyên")}</option>
                {waves.filter((w) => w.id !== x.maWave).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label data-req htmlFor="ly-do-doi" style={lbl}>{t("Lý do đổi")}</label>
            <input id="ly-do-doi" value={why} onChange={(e) => setWhy(e.target.value)} placeholder={t("Ví dụ: VĐV xin chạy cùng nhóm bạn")} style={inp()} />
          </div>
          <p style={sx("margin:0;font-size:13px;color:#56617A")}>{t("BIB phải nằm trong dải của cự ly và chưa ai dùng. Chỉ chuyển sang wave muộn hơn.")}</p>
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
            <button type="button" disabled={busy || !bib.trim() || !why.trim()} onClick={() => run(() => api(`/organizer/registrations/${x.maDangKy}/change-bib`, { method: "PUT", body: { soBibMoi: bib.trim(), lyDoThayDoi: why.trim(), ...(wave ? { maWaveMoi: wave } : {}) } }), bib.trim() === x.soBib ? t("Đã đổi wave.") : wave ? t("Đã đổi BIB và wave.") : t("Đã đổi BIB."))} style={{ ...btnN, opacity: bib.trim() && why.trim() ? 1 : 0.45 }}>{t("Lưu thay đổi")}</button>
            <button type="button" onClick={() => setMode("")} style={btnL}>{t("Thôi")}</button>
          </div>
        </div>
      )}
      {err && <div style={sx("margin-top:10px")}><Notice>{t(err)}</Notice></div>}
      {ok && <p role="status" style={sx("margin:10px 0 0;color:#00695E;font-weight:700")}>{ok}</p>}
    </div>
  );
}
