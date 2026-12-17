"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Cta, DatePost, ErrorState, RowSkeleton, Shell } from "@/components/ui";
import { daysUntil, fmtDayMonth, fmtDuration, fmtDate, dateParts } from "@/lib/format";
import {
  activeDistances, feeText, lookOf, regPhase, provinceOf, sortDistances, usePublicRace, usePublicRaces,
  type RaceListItem, type Tab,
} from "@/lib/races";
import { useSession } from "@/lib/session";
import { sx } from "@/lib/sx";

const TERMS = [
  { q: "BIB là gì?", a: "Số áo của bạn trong giải. Dán trước ngực, không đổi cho người khác." },
  { q: "Gun Time và Chip Time khác nhau thế nào?", a: "Gun Time tính từ lúc súng lệnh nổ, dùng để xếp hạng chung cuộc và trao giải top đầu. Chip Time tính từ lúc chính bạn bước qua thảm Start, dùng cho hạng nhóm tuổi và là thành tích cá nhân của bạn." },
  { q: "COT là gì?", a: "Giờ đóng cửa của mỗi trạm, tính từ lúc wave của bạn xuất phát. Qua giờ này bạn có thể phải dừng cuộc đua." },
  { q: "Race-kit nhận ở đâu?", a: "Tại quầy của ban tổ chức trước ngày chạy, gồm BIB và chip. Mang mã QR trong tài khoản đến để nhận." },
];

const MONTHS = ["", "THÁNG 1", "THÁNG 2", "THÁNG 3", "THÁNG 4", "THÁNG 5", "THÁNG 6", "THÁNG 7", "THÁNG 8", "THÁNG 9", "THÁNG 10", "THÁNG 11", "THÁNG 12"];

export default function HomePage() {
  const router = useRouter();
  const isOrganizer = !!useSession()?.user?.roles.includes("ORGANIZER");
  const soon = usePublicRaces({ status: "APPROVED" });
  const live = usePublicRaces({ status: "RUNNING" });
  const done = usePublicRaces({ status: "FINISHED" });
  const [tab, setTab] = useState<Tab>("soon");
  const [dist, setDist] = useState("");
  const [tinh, setTinh] = useState("");
  const [bib, setBib] = useState("");

  const lists: Record<Tab, typeof soon> = { soon, live, done };
  const all = useMemo(
    () => [...(soon.data?.items ?? []), ...(live.data?.items ?? []), ...(done.data?.items ?? [])],
    [soon.data, live.data, done.data],
  );
  const distOptions = useMemo(
    () => sortDistances(Array.from(new Set(all.flatMap((r) => activeDistances(r.cuLy).map((d) => d.tenCuLy)))).map((t) => ({ tenCuLy: t }))).map((d) => d.tenCuLy),
    [all],
  );
  const provinces = useMemo(() => Array.from(new Set(all.map((r) => provinceOf(r.diaDiem)).filter(Boolean))).sort(), [all]);

  const current = lists[tab];
  const items = (current.data?.items ?? []).filter(
    (r) => (!dist || activeDistances(r.cuLy).some((d) => d.tenCuLy === dist)) && (!tinh || provinceOf(r.diaDiem) === tinh),
  );
  const ordered = tab === "done" ? [...items].reverse() : items;
  const recent = [...(done.data?.items ?? [])].reverse().slice(0, 3);

  return (
    <Shell>
      <Course races={soon.data?.items ?? []} loading={soon.isLoading} />

      <div className="page-cols" style={sx("max-width:1320px;margin:0 auto;padding:32px clamp(16px,3vw,48px) 56px;display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:48px;align-items:start")}>
        <main>
          <div style={sx("display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 24px;border-bottom:1px solid #E2E8F0")}>
            <div role="tablist" aria-label="Lọc theo thời điểm" style={sx("display:flex;gap:28px;overflow-x:auto;white-space:nowrap")}>
              {([["soon", "Sắp diễn ra"], ["live", "Đang diễn ra"], ["done", "Đã kết thúc"]] as [Tab, string][]).map(([k, label]) => {
                const on = tab === k;
                return (
                  <button key={k} type="button" role="tab" aria-selected={on} onClick={() => setTab(k)} style={sx(`min-height:48px;padding:0;background:none;border:none;border-bottom:3px solid ${on ? "#FF5A1F" : "transparent"};margin-bottom:-1px;color:#0F1A36;cursor:pointer;font-weight:${on ? 800 : 500};transition:border-color .2s`)}>
                    {label} <span style={sx("color:#3A4663;font-weight:600")}>{lists[k].data?.total ?? ""}</span>
                  </button>
                );
              })}
            </div>
            <div style={sx("display:flex;gap:12px;padding-bottom:8px")}>
              <label style={sx("display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600")}>
                Cự ly
                <select value={dist} onChange={(e) => setDist(e.target.value)} style={sx("height:40px;padding:0 30px 0 10px;background:#fff;color:#0F1A36;border:1px solid #8391A8;border-radius:6px;font-weight:500")}>
                  <option value="">Tất cả</option>
                  {distOptions.map((d) => <option key={d}>{d}</option>)}
                </select>
              </label>
              <label className="hide-sm" style={sx("display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600")}>
                Tỉnh
                <select value={tinh} onChange={(e) => setTinh(e.target.value)} style={sx("height:40px;padding:0 30px 0 10px;background:#fff;color:#0F1A36;border:1px solid #8391A8;border-radius:6px;font-weight:500")}>
                  <option value="">Tất cả</option>
                  {provinces.map((p) => <option key={p}>{p}</option>)}
                </select>
              </label>
            </div>
          </div>

          {current.isLoading && <RowSkeleton />}
          {current.isError && <ErrorState error={current.error} onRetry={() => current.refetch()} />}
          {current.isSuccess && ordered.length > 0 && (
            <ul style={sx("list-style:none;margin:0;padding:0")}>
              {ordered.map((r) => <HomeRow key={r.maGiai} r={r} />)}
            </ul>
          )}
          {current.isSuccess && ordered.length === 0 && (
            <div className="fade-up" style={sx("padding:48px 0;text-align:center;border-bottom:1px solid #E2E8F0")}>
              <p style={sx("margin:0;font-weight:700;font-size:17px")}>{dist || tinh ? "Không có giải nào khớp bộ lọc" : "Chưa có giải nào ở mục này"}</p>
              {(dist || tinh) && (
                <button type="button" onClick={() => { setDist(""); setTinh(""); }} style={sx("min-height:44px;margin-top:12px;padding:0 18px;background:#0F1A36;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer")}>Bỏ bộ lọc</button>
              )}
            </div>
          )}

          <section aria-labelledby="kq" style={sx("margin-top:48px")}>
            <h2 id="kq" style={sx("margin:0 0 8px;font-size:17px;font-weight:800")}>Kết quả mới công bố</h2>
            {recent.length === 0 && <p style={sx("margin:0;padding:14px 0;border-top:1px solid #E2E8F0;color:#3A4663")}>Chưa có giải nào công bố kết quả.</p>}
            {recent.map((k) => (
              <div key={k.maGiai} style={sx("display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 16px;min-height:56px;border-top:1px solid #E2E8F0")}>
                <span><span style={sx("font-weight:700")}>{k.tenGiai}</span><span style={sx("color:#3A4663")}>, {fmtDate(k.thoiGianToChuc)}</span></span>
                <Link href={`/ket-qua?giai=${k.maGiai}`} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:700;text-underline-offset:3px")}>Xem bảng xếp hạng</Link>
              </div>
            ))}
          </section>

          {isOrganizer && (
            <div style={sx("display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 24px;margin-top:40px;padding:20px 0;border-top:1px solid #E2E8F0;border-bottom:1px solid #E2E8F0")}>
              <span style={sx("max-width:60ch")}><strong>Khu Ban tổ chức.</strong> Tạo giải, duyệt đơn, điều hành ngày chạy và công bố kết quả ở một nơi.</span>
              <Link href="/quan-ly/tao-giai" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 18px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none;border-radius:6px")}>Tạo giải chạy</Link>
            </div>
          )}
        </main>

        <aside style={sx("display:flex;flex-direction:column;gap:32px")}>
          <section aria-labelledby="bib" style={sx("padding:20px;background:#00A896;color:#0F1A36;border-radius:6px")}>
            <h2 id="bib" style={sx("margin:0;font-size:17px;font-weight:800")}>Tra cứu BIB</h2>
            <p style={sx("margin:2px 0 14px;font-size:14px;font-weight:500")}>Theo dõi một VĐV trên đường chạy. Không cần đăng nhập.</p>
            <form onSubmit={(e) => { e.preventDefault(); router.push(`/tra-cuu${bib ? `?bib=${bib}` : ""}`); }} style={sx("display:flex;gap:8px")}>
              <label htmlFor="sobib" className="sr-only">Số BIB</label>
              <input id="sobib" inputMode="numeric" autoComplete="off" value={bib} onChange={(e) => setBib(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 10))} placeholder="Ví dụ 1024" style={sx("flex:1 1 auto;min-width:0;height:48px;padding:0 14px;background:#fff;color:#0F1A36;border:none;border-radius:6px;font-weight:700")} />
              <button type="submit" style={sx("display:inline-flex;align-items:center;min-height:48px;padding:0 18px;background:#0F1A36;color:#fff;font-weight:700;border:none;border-radius:6px;cursor:pointer")}>Xem</button>
            </form>
          </section>

          <LiveCard race={live.data?.items[0]} />

          <section aria-labelledby="moi">
            <h2 id="moi" style={sx("margin:0 0 4px;font-size:17px;font-weight:800")}>Lần đầu chạy giải?</h2>
            {TERMS.map((t) => (
              <details key={t.q} style={sx("border-top:1px solid #E2E8F0;padding:12px 0")}>
                <summary style={sx("font-weight:700")}>{t.q}</summary>
                <p className="fade-up" style={sx("margin:6px 0 0;color:#3A4663;font-size:14px;text-wrap:pretty")}>{t.a}</p>
              </details>
            ))}
          </section>
        </aside>
      </div>
    </Shell>
  );
}

function HomeRow({ r }: { r: RaceListItem }) {
  const v = lookOf(r);
  const dists = sortDistances(activeDistances(r.cuLy)).map((d) => d.tenCuLy);
  return (
    <li className="race-row row-grid fade-up" style={sx("padding:18px 12px;margin:0 -12px;border-bottom:1px solid #E2E8F0;border-radius:4px")}>
      <DatePost iso={r.thoiGianToChuc} off={v.off} />
      <span style={sx("min-width:0")}>
        <Link className="race-name" href={`/giai/${r.maGiai}`} style={sx("display:block;font-weight:800;font-size:17px;line-height:1.3;text-decoration:none")}>{r.tenGiai}</Link>
        <span style={sx("display:block;color:#3A4663;font-size:14px")}>{[r.diaDiem, v.note].filter(Boolean).join(", ")}</span>
        <span style={sx("display:flex;align-items:center;gap:10px;margin-top:8px")}>
          <span style={sx(`padding:2px 8px;background:${v.sBg};color:${v.sFg};font-size:12px;font-weight:800;border-radius:3px`)}>{v.status}</span>
          {r.hanDongDangKy && regPhase(r) === "open" && (
            <span style={sx("font-size:12px;font-weight:600;color:#3A4663")}>Đóng đăng ký {fmtDayMonth(r.hanDongDangKy)}</span>
          )}
        </span>
      </span>
      <span className="hide-md" style={sx("display:flex;flex-wrap:wrap;gap:6px")}>
        {dists.map((k) => <span key={k} style={sx("padding:2px 8px;border:1.5px solid #0F1A36;border-radius:3px;font-size:12px;font-weight:800")}>{k}</span>)}
      </span>
      <span className="row-cta" style={sx("text-align:right")}>
        <span style={sx("display:block;margin-bottom:6px;font-size:14px;font-weight:700")}>{feeText(r)}</span>
        <Cta look={v} />
      </span>
    </li>
  );
}

/** Đường chạy của mùa giải: mỗi cột mốc là một giải đặt theo ngày. */
function Course({ races, loading }: { races: RaceListItem[]; loading: boolean }) {
  const [now] = useState(() => Date.now());
  const dated = races.filter((r) => r.thoiGianToChuc && daysUntil(r.thoiGianToChuc, now) >= 0);
  const last = dated.length ? new Date(dated[dated.length - 1].thoiGianToChuc!).getTime() : now + 90 * 864e5;
  const T0 = now;
  const SPAN = Math.max(last + 14 * 864e5 - T0, 60 * 864e5);
  const pct = (t: number) => (((t - T0) / SPAN) * 96 + 2).toFixed(2) + "%";
  const end = dateParts(new Date(T0 + SPAN).toISOString());
  const months: { label: string; x: string }[] = [];
  const startP = dateParts(new Date(T0).toISOString());
  let y = startP.year;
  let m = startP.month + 1;
  for (let i = 0; i < 18; i++) {
    if (m > 12) { m = 1; y++; }
    const t = Date.UTC(y, m - 1, 1) - 7 * 3600e3;
    if (t > T0 + SPAN) break;
    months.push({ label: MONTHS[m] + (m === 1 ? `, ${y}` : ""), x: pct(t) });
    m++;
  }
  return (
    <section aria-labelledby="tuyen" style={sx("background:#0F1A36;color:#fff")}>
      <div style={sx("max-width:1320px;margin:0 auto;padding:20px clamp(16px,3vw,48px) 0")}>
        <div style={sx("display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 24px")}>
          <h1 id="tuyen" style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3;letter-spacing:-.01em")}>Mùa giải đến tháng {end.month}, {end.year}</h1>
          <p style={sx("margin:0;color:#C3CDE0;font-size:14px")}>Mỗi cột mốc là một giải, đặt theo ngày chạy. Bấm để xem giải.</p>
        </div>
        <div className="course-scroll" style={sx("margin-top:20px")}>
          <div className="course" aria-label="Các giải sắp tới theo ngày" style={sx("position:relative;height:184px")}>
            <div className="road-line" aria-hidden="true" style={sx("position:absolute;left:0;right:0;top:116px;height:4px;background:#2F3F6B;border-radius:2px")} />
            {months.map((mo) => (
              <span key={mo.label} aria-hidden="true" style={sx(`position:absolute;left:${mo.x};top:128px;padding-left:8px;border-left:1px solid #2F3F6B;white-space:nowrap;font-size:12px;font-weight:700;letter-spacing:.04em;color:#C3CDE0`)}>{mo.label}</span>
            ))}
            <span aria-hidden="true" style={sx("position:absolute;left:0;top:108px;width:20px;height:20px;background:#FF5A1F;border:4px solid #0F1A36;border-radius:50%;transform:translateX(-4px)")} />
            <span style={sx("position:absolute;left:0;top:152px;font-size:12px;font-weight:800;color:#FF8A66")}>Hôm nay, {fmtDayMonth(new Date(now).toISOString())}</span>
            {!loading && dated.length === 0 && (
              <span style={sx("position:absolute;left:12%;top:72px;color:#C3CDE0;font-weight:600")}>Chưa có giải nào sắp diễn ra.</span>
            )}
            {dated.map((r, i) => {
              const ok = regPhase(r) === "open";
              // Giải trùng hoặc rất gần ngày giải trước: đẩy sang phải và nâng cột cao hơn.
              let bump = 0;
              for (let j = i - 1; j >= 0; j--) {
                const gap = (new Date(r.thoiGianToChuc!).getTime() - new Date(dated[j].thoiGianToChuc!).getTime()) / SPAN;
                if (gap < 0.06) bump++;
                else break;
              }
              const short = r.tenGiai.replace(/\s*\d{4}$/, "").split(/\s+/).slice(0, 3).join(" ");
              return (
                <Link
                  key={r.maGiai}
                  className="post"
                  href={`/giai/${r.maGiai}`}
                  aria-label={`${r.tenGiai}, ${fmtDate(r.thoiGianToChuc)}${ok ? "" : ", " + lookOf(r).status}`}
                  style={sx(`position:absolute;left:calc(${pct(new Date(r.thoiGianToChuc!).getTime())} + ${bump * 72}px);bottom:68px;width:96px;transform:translateX(-50%);text-align:center;color:#fff;text-decoration:none;animation-delay:${(0.15 + i * 0.07).toFixed(2)}s`)}
                >
                  <span style={sx("display:inline-block;min-width:60px;background:#fff;color:#0F1A36;border-radius:6px 6px 2px 2px;overflow:hidden")}>
                    <span style={sx(`display:block;height:12px;background:${ok ? "#FF5A1F" : "#8391A8"}`)} />
                    <span style={sx("display:block;padding:3px 10px 5px;font-weight:900;font-size:22px;line-height:1.1;letter-spacing:-.02em")}>{dateParts(r.thoiGianToChuc!).day}</span>
                  </span>
                  <span aria-hidden="true" style={sx(`display:block;width:3px;height:${bump ? 12 + (bump % 2) * 28 : i % 2 ? 40 : 12}px;margin:0 auto;background:#fff`)} />
                  <span className="post-label" style={sx("position:absolute;left:50%;bottom:calc(100% + 6px);width:72px;transform:translateX(-50%);font-size:12px;font-weight:700;line-height:1.25;color:#fff")}>{short}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Thẻ "Đang diễn ra": đồng hồ chạy từ súng lệnh của wave đầu tiên. */
function LiveCard({ race }: { race?: RaceListItem }) {
  const detail = usePublicRace(race?.maGiai);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!race) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [race]);
  if (!race) return null;
  const waves = (detail.data?.cuLy ?? []).flatMap((d) => d.wave.map((w) => ({ ...w, dist: d.tenCuLy })));
  const started = waves.filter((w) => w.gunStartTime).sort((a, b) => a.gunStartTime!.localeCompare(b.gunStartTime!));
  const first = started[0];
  return (
    <section aria-labelledby="live">
      <h2 id="live" style={sx("margin:0 0 10px;font-size:17px;font-weight:800")}>Đang diễn ra</h2>
      <Link href={`/tra-cuu?giai=${race.maGiai}`} style={sx("display:block;padding:18px 20px;background:#0F1A36;color:#fff;border-radius:6px;text-decoration:none")}>
        <span style={sx("display:block;font-weight:700")}>{race.tenGiai}</span>
        <span style={sx("display:block;font-size:13px;color:#C3CDE0")}>{race.diaDiem}{first ? `. ${first.name}, cự ly ${first.dist}` : ""}</span>
        <span style={sx("display:block;margin-top:10px;font-weight:900;font-size:36px;line-height:1;letter-spacing:-.02em")}>
          {first ? fmtDuration((now - new Date(first.gunStartTime!).getTime()) / 1000) : "--:--:--"}
        </span>
        <span style={sx("display:flex;justify-content:space-between;margin-top:10px;font-size:13px;color:#C3CDE0")}>
          <span>{started.length} / {waves.length || "?"} wave đã xuất phát</span>
          <span style={sx("display:inline-flex;align-items:center;gap:6px")}><span className="blink" aria-hidden="true" style={sx("width:8px;height:8px;border-radius:50%;background:#FF5A1F")} />Trực tiếp</span>
        </span>
      </Link>
    </section>
  );
}
