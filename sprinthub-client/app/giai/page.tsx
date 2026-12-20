"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { ErrorState, RaceRow, RowSkeleton, Shell } from "@/components/ui";
import { dateParts } from "@/lib/format";
import { activeDistances, lookOf, minFee, provinceOf, sortDistances, usePublicRaces, type Tab } from "@/lib/races";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";
import { PageBand } from "@/components/Scenery";

export default function Page() {
  return (
    <Suspense>
      <RaceListPage />
    </Suspense>
  );
}

const selectStyle = sx("width:100%;height:44px;margin-top:3px;padding:0 8px;background:#fff;border:1px solid #8391A8;border-radius:6px");

function RaceListPage() {
  const params = useSearchParams();
  const { t } = useT();
  const soon = usePublicRaces({ status: "APPROVED" });
  const live = usePublicRaces({ status: "RUNNING" });
  const done = usePublicRaces({ status: "FINISHED" });
  const lists = { soon, live, done };
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) || "soon");
  const [q, setQ] = useState(params.get("q") ?? "");
  const [sort, setSort] = useState("date");
  const [tinh, setTinh] = useState("");
  const [month, setMonth] = useState("");
  const [dist, setDist] = useState<string[]>([]);
  const [openOnly, setOpenOnly] = useState(false);
  const [free, setFree] = useState(false);
  const [showF, setShowF] = useState(false);

  const all = useMemo(
    () => [...(soon.data?.items ?? []), ...(live.data?.items ?? []), ...(done.data?.items ?? [])],
    [soon.data, live.data, done.data],
  );
  const distOptions = useMemo(
    () => sortDistances(Array.from(new Set(all.flatMap((r) => activeDistances(r.cuLy).map((d) => d.tenCuLy)))).map((n) => ({ tenCuLy: n }))).map((d) => d.tenCuLy),
    [all],
  );
  const provinces = useMemo(() => Array.from(new Set(all.map((r) => provinceOf(r.diaDiem)).filter(Boolean))).sort(), [all]);
  const monthKey = (iso: string | null) => {
    if (!iso) return "";
    const p = dateParts(iso);
    return `${String(p.month).padStart(2, "0")}.${p.year}`;
  };
  const months = useMemo(() => {
    const keys = Array.from(new Set(all.map((r) => monthKey(r.thoiGianToChuc)).filter(Boolean)));
    return keys.sort((a, b) => a.slice(3).localeCompare(b.slice(3)) || a.localeCompare(b));
  }, [all]);

  const cur = lists[tab];
  const low = (x: string) => x.toLocaleLowerCase("vi");
  let shown = (cur.data?.items ?? []).filter(
    (r) =>
      (!q || low(`${r.tenGiai} ${r.diaDiem ?? ""}`).includes(low(q))) &&
      (!dist.length || activeDistances(r.cuLy).some((d) => dist.includes(d.tenCuLy))) &&
      (!tinh || provinceOf(r.diaDiem) === tinh) &&
      (!month || monthKey(r.thoiGianToChuc) === month) &&
      (!openOnly || lookOf(r).canReg) &&
      (!free || minFee(r) === 0),
  );
  if (tab === "done") shown = [...shown].reverse();
  if (sort === "fee") shown = [...shown].sort((a, b) => (minFee(a) ?? 1e12) - (minFee(b) ?? 1e12));
  const reset = () => { setQ(""); setTinh(""); setMonth(""); setDist([]); setOpenOnly(false); setFree(false); };

  return (
    <Shell active="races" hideSearch>
      <PageBand>
        <div style={sx("display:flex;flex-wrap:wrap;gap:12px 16px;align-items:center")}>
          <h1 style={sx("margin:0;flex:none")}>{t("Giải chạy")}</h1>
          <div style={sx("flex:1 1 240px")}>
            <label htmlFor="q" className="sr-only">{t("Tìm giải chạy")}</label>
            <input id="q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Tìm theo tên giải hoặc địa điểm")} style={sx("width:100%;height:48px;padding:0 14px;background:#fff;border:2px solid #0F1A36;border-radius:6px")} />
          </div>
          <div style={sx("display:flex;align-items:center;gap:6px")}>
            <label htmlFor="sx" style={sx("font-weight:700;white-space:nowrap")}>{t("Sắp xếp")}</label>
            <select id="sx" value={sort} onChange={(e) => setSort(e.target.value)} style={sx("height:48px;padding:0 8px;background:#fff;border:2px solid #0F1A36;border-radius:6px")}>
              <option value="date">{t("Ngày gần nhất")}</option>
              <option value="fee">{t("Lệ phí thấp nhất")}</option>
            </select>
          </div>
          <button className="show-sm" type="button" aria-expanded={showF} onClick={() => setShowF(!showF)} style={sx("align-items:center;min-height:44px;padding:0 14px;background:#fff;border:1.5px solid #0F1A36;border-radius:6px;color:#0F1A36;font-weight:600;cursor:pointer")}>{t("Bộ lọc")}</button>
        </div>
      </PageBand>
      <main style={sx("max-width:1320px;margin:0 auto;padding:8px clamp(16px,3vw,48px) 56px")}>

        <div role="tablist" className="tabs" aria-label={t("Lọc theo thời điểm")} style={sx("display:flex;gap:0 28px;margin-top:24px;border-bottom:1px solid #E2E8F0;overflow-x:auto;white-space:nowrap")}>
          {([["soon", "Sắp diễn ra"], ["live", "Đang diễn ra"], ["done", "Đã kết thúc"]] as [Tab, string][]).map(([k, label]) => {
            const on = tab === k;
            return (
              <button key={k} type="button" role="tab" aria-selected={on} onClick={() => setTab(k)} style={sx(`min-height:48px;padding:0;background:none;border:none;border-bottom:3px solid ${on ? "#FF5A1F" : "transparent"};margin-bottom:-1px;color:#0F1A36;cursor:pointer;font-size:15px;font-weight:${on ? 700 : 500};transition:border-color .2s`)}>
                {t(label)} ({lists[k].data?.total ?? 0})
              </button>
            );
          })}
        </div>

        <div style={sx("display:flex;flex-wrap:wrap;gap:32px 48px;margin-top:28px;align-items:flex-start")}>
          <aside className={showF ? "fade-up" : "hide-sm"} aria-label={t("Bộ lọc")} style={sx("flex:1 1 220px;padding-top:4px")}>
            <fieldset style={sx("border:none;margin:0;padding:0")}>
              <legend style={sx("font-weight:700;padding:0;margin-bottom:2px")}>{t("Cự ly")}</legend>
              {distOptions.map((d) => (
                <label key={d} style={sx("display:flex;align-items:center;gap:8px;min-height:36px;cursor:pointer")}>
                  <input type="checkbox" checked={dist.includes(d)} onChange={() => setDist(dist.includes(d) ? dist.filter((x) => x !== d) : [...dist, d])} style={sx("width:18px;height:18px;accent-color:#0F1A36")} />
                  {d}
                </label>
              ))}
              {!distOptions.length && <p style={sx("margin:4px 0;color:#56617A")}>{t("Chưa có dữ liệu cự ly.")}</p>}
            </fieldset>
            <label htmlFor="t" style={sx("display:block;margin-top:10px;font-weight:700")}>{t("Tỉnh, thành")}</label>
            <select id="t" value={tinh} onChange={(e) => setTinh(e.target.value)} style={selectStyle}>
              <option value="">{t("Tất cả")}</option>
              {provinces.map((p) => <option key={p}>{p}</option>)}
            </select>
            <label htmlFor="m" style={sx("display:block;margin-top:10px;font-weight:700")}>{t("Thời gian")}</label>
            <select id="m" value={month} onChange={(e) => setMonth(e.target.value)} style={selectStyle}>
              <option value="">{t("Mọi tháng")}</option>
              {months.map((m) => <option key={m} value={m}>{t("Tháng {m}/{y}", { m: Number(m.slice(0, 2)), y: m.slice(3) })}</option>)}
            </select>
            <div style={sx("margin-top:10px;border-top:1px solid #EEF2F7;padding-top:6px")}>
              <label style={sx("display:flex;align-items:center;gap:8px;min-height:36px;cursor:pointer")}><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} style={sx("width:18px;height:18px;accent-color:#0F1A36")} />{t("Còn nhận đăng ký")}</label>
              <label style={sx("display:flex;align-items:center;gap:8px;min-height:36px;cursor:pointer")}><input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} style={sx("width:18px;height:18px;accent-color:#0F1A36")} />{t("Miễn phí")}</label>
            </div>
            <button type="button" onClick={reset} style={sx("min-height:44px;padding:0;background:none;border:none;font-weight:600;text-decoration:underline;color:#0F1A36;cursor:pointer")}>{t("Bỏ bộ lọc")}</button>
          </aside>

          <section aria-label={t("Kết quả")} style={sx("flex:999 1 560px;min-width:0")}>
            <div aria-live="polite" style={sx("margin-bottom:10px;color:#3A4663;font-weight:600")}>{cur.isSuccess ? t("{n} giải phù hợp", { n: shown.length }) : " "}</div>
            {cur.isLoading && <div style={sx("border-top:1px solid #E2E8F0")}><RowSkeleton n={5} /></div>}
            {cur.isError && <ErrorState error={cur.error} onRetry={() => cur.refetch()} />}
            {cur.isSuccess && shown.length > 0 && (
              <div style={sx("border-top:1px solid #E2E8F0")}>
                {shown.map((r) => <RaceRow key={r.maGiai} r={r} />)}
              </div>
            )}
            {cur.isSuccess && shown.length === 0 && (
              <div className="fade-up" style={sx("padding:32px 16px;border-top:1px solid #E2E8F0;text-align:center")}>
                <div style={sx("font-weight:700;font-size:16px")}>{t("Không có giải nào khớp bộ lọc")}</div>
                <p style={sx("margin:4px 0 0;color:#3A4663")}>{t("Thử bỏ bớt điều kiện hoặc xem các giải sắp diễn ra.")}</p>
              </div>
            )}
          </section>
        </div>
      </main>
    </Shell>
  );
}
