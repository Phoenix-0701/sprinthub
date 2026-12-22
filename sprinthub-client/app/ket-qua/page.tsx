"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ErrorState, Shell } from "@/components/ui";
import { fmtDayMonth, fmtDuration, fmtTime } from "@/lib/format";
import { activeDistances, sortDistances, usePublicRace, usePublicRaces } from "@/lib/races";
import { STATUS_LABEL, useBoard, useVersions } from "@/lib/results";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";
import { PageBand } from "@/components/Scenery";

export default function Page() {
  return (
    <Suspense>
      <RankingPage />
    </Suspense>
  );
}

const LIMIT = 50;
const GRID = "display:grid;grid-template-columns:96px 72px 1fr 130px 110px 110px 80px 120px;gap:12px";

function RankingPage() {
  const router = useRouter();
  const { t } = useT();
  const params = useSearchParams();
  const done = usePublicRaces({ status: "FINISHED" });
  const live = usePublicRaces({ status: "RUNNING" });
  const races = useMemo(() => [...[...(done.data?.items ?? [])].reverse(), ...(live.data?.items ?? [])], [done.data, live.data]);
  const [giaiPick, setGiai] = useState(params.get("giai") ?? "");
  const giai = giaiPick || races[0]?.maGiai || "";
  const race = usePublicRace(giai || undefined);
  const none = !giai && done.isSuccess && live.isSuccess;
  const dists = useMemo(() => sortDistances(activeDistances(race.data?.cuLy ?? [])), [race.data]);
  const [culyPick, setCuly] = useState(params.get("culy") ?? "");
  const culy = dists.some((d) => d.maCuLy === culyPick) ? culyPick : dists[0]?.maCuLy ?? "";
  const [sex, setSex] = useState<"MALE" | "FEMALE">("MALE");
  const [age, setAge] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState<number | undefined>();

  useEffect(() => {
    if (giai) router.replace(`/ket-qua?giai=${giai}${culy ? `&culy=${culy}` : ""}`, { scroll: false });
  }, [giai, culy, router]);

  const dist = dists.find((d) => d.maCuLy === culy);
  const groups = (dist?.nhomTuoi ?? []).filter((g) => !g.genderCategory || g.genderCategory === sex).sort((a, b) => a.minAge - b.minAge);
  const bibQuery = /^\d+$/.test(q.trim()) ? q.trim() : "";
  const byChip = !!age;
  const board = useBoard(dist?.maCuLy, {
    rankingType: byChip ? "AGE_GROUP_CHIP" : "OVERALL_GUN",
    gioiTinh: sex,
    maNhomTuoi: age || undefined,
    soBIB: bibQuery || undefined,
    page,
    limit: LIMIT,
    version,
  });
  const versions = useVersions(dist?.maCuLy);

  const low = (x: string) => x.toLocaleLowerCase("vi");
  const rows = (board.data?.items ?? []).filter((r) => bibQuery || !q.trim() || low(r.hoTen).includes(low(q.trim())));
  const v = board.data?.version;
  const vList = versions.data ?? [];
  const latest = vList[0]?.versionNumber;
  const label = !v
    ? { chip: t("CHƯA CÔNG BỐ"), bg: "#FCEFC9", fg: "#7A4E00", body: t("Ban tổ chức đang xác minh. Kết quả hiện ở đây sau khi công bố; trong lúc chờ, bạn có thể tra cứu BIB để xem tiến trình.") }
    : v.versionNumber > 1
      ? { chip: t("ĐÃ CẬP NHẬT LÚC {time}", { time: v.publishedAt ? `${fmtTime(v.publishedAt)}, ${fmtDayMonth(v.publishedAt)}` : "" }), bg: "#E2EAFB", fg: "#123F8C", body: t("Kết quả được hiệu chỉnh sau khi xử lý khiếu nại. Đây là phiên bản {v}.", { v: v.versionNumber }) }
      : { chip: t("CHÍNH THỨC"), bg: "#D6F5F0", fg: "#00695E", body: t("Kết quả đã công bố. Khiếu nại được nhận đến hết {h} giờ sau khi công bố.", { h: race.data?.hanKhieuNai ?? 48 }) };
  const totalPages = Math.max(1, Math.ceil((board.data?.total ?? 0) / LIMIT));
  const pill = (on: boolean) =>
    sx(`min-width:64px;height:44px;padding:0 12px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:6px;font-weight:700;cursor:pointer;transition:background-color .15s,color .15s`);
  const resetPage = () => { setPage(1); };

  return (
    <Shell active="ranking">
      <PageBand>
        <nav aria-label={t("Đường dẫn")} style={sx("display:flex;gap:6px;align-items:center;min-height:32px;color:#0F1A36;font-weight:600")}>
          <Link href="/giai">{t("Giải chạy")}</Link>
          {race.data && (<><span aria-hidden="true">/</span><Link href={`/giai/${race.data.maGiai}`}>{race.data.tenGiai}</Link></>)}
        </nav>
        <div style={sx("display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 16px")}>
          <h1 style={sx("margin:4px 0 0")}>{t("Bảng xếp hạng")}</h1>
          <div style={sx("flex:0 1 360px")}>
            <label htmlFor="giai" className="sr-only">{t("Giải chạy")}</label>
            <select id="giai" value={giai} onChange={(e) => { setGiai(e.target.value); setCuly(""); setAge(""); setVersion(undefined); resetPage(); }} style={sx("width:100%;height:48px;padding:0 10px;background:#fff;border:2px solid #0F1A36;border-radius:6px")}>
              {!races.length && <option value="">{done.isLoading ? t("Đang tải...") : t("Chưa có giải nào")}</option>}
              {races.map((r) => <option key={r.maGiai} value={r.maGiai}>{r.tenGiai}</option>)}
            </select>
          </div>
        </div>
      </PageBand>
      <main style={sx("max-width:1320px;margin:0 auto;padding:8px clamp(16px,3vw,48px) 56px")}>

        {dist && (
          <div className="fade-up" style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:16px")}>
            <span style={sx(`display:inline-flex;align-items:center;min-height:32px;padding:0 12px;background:${label.bg};color:${label.fg};border-radius:4px;font-size:13px;font-weight:700`)}>{label.chip}</span>
            <span style={sx("color:#3A4663")}>{label.body}</span>
            {vList.length > 1 && (
              <label style={sx("display:inline-flex;align-items:center;gap:6px;margin-left:auto;font-weight:600")}>
                {t("Phiên bản")}
                <select value={version ?? ""} onChange={(e) => { setVersion(e.target.value ? Number(e.target.value) : undefined); resetPage(); }} style={sx("height:36px;padding:0 8px;background:#fff;border:1px solid #8391A8;border-radius:6px")}>
                  {vList.map((x) => <option key={x.id} value={x.versionNumber === latest ? "" : x.versionNumber}>v{x.versionNumber}{x.versionNumber === latest ? ` (${t("mới nhất")})` : ""}</option>)}
                </select>
              </label>
            )}
          </div>
        )}

        {done.isError && !races.length && <div style={sx("margin-top:16px")}><ErrorState error={done.error} onRetry={() => { done.refetch(); live.refetch(); }} /></div>}
        {none && (
          <div className="fade-up" style={sx("margin-top:16px;padding:48px 16px;text-align:center")}>
            <p style={sx("margin:0;font-weight:700;font-size:17px")}>{t("Chưa có giải nào có kết quả")}</p>
            <p style={sx("margin:4px 0 16px;color:#3A4663")}>{t("Bảng xếp hạng hiện ở đây khi giải đầu tiên bắt đầu chạy.")}</p>
            <Link href="/giai" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 20px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none")}>{t("Xem các giải")}</Link>
          </div>
        )}

        {(giai || !none) && !(done.isError && !races.length) && (<>
        <div style={sx("display:flex;flex-wrap:wrap;gap:16px 24px;align-items:flex-end;margin:10px 0")}>
          <fieldset style={sx("border:none;margin:0;padding:0")}>
            <legend style={sx("font-weight:600;font-size:14px;margin-bottom:6px;padding:0")}>{t("Cự ly")}</legend>
            <div style={sx("display:flex;flex-wrap:wrap;gap:6px")}>
              {race.isLoading && <span className="skeleton" style={sx("width:140px;height:44px")} />}
              {dists.map((d) => (
                <button key={d.maCuLy} type="button" aria-pressed={d.maCuLy === culy} onClick={() => { setCuly(d.maCuLy); setAge(""); setVersion(undefined); resetPage(); }} style={pill(d.maCuLy === culy)}>{d.tenCuLy}</button>
              ))}
            </div>
          </fieldset>
          <fieldset style={sx("border:none;margin:0;padding:0")}>
            <legend style={sx("font-weight:600;font-size:14px;margin-bottom:6px;padding:0")}>{t("Giới tính")}</legend>
            <div style={sx("display:flex;gap:6px")}>
              {([["MALE", "Nam"], ["FEMALE", "Nữ"]] as const).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={sex === k} onClick={() => { setSex(k); setAge(""); resetPage(); }} style={pill(sex === k)}>{t(l)}</button>
              ))}
            </div>
          </fieldset>
          <div style={sx("flex:0 1 220px")}>
            <label htmlFor="tuoi" style={sx("display:block;font-weight:600;font-size:14px;margin-bottom:6px")}>{t("Nhóm tuổi")}</label>
            <select id="tuoi" value={age} onChange={(e) => { setAge(e.target.value); resetPage(); }} style={sx("width:100%;height:44px;padding:0 10px;background:#fff;border:1px solid #8391A8;border-radius:6px")}>
              <option value="">{t("Tất cả")}</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
            </select>
          </div>
          <div style={sx("flex:1 1 200px")}>
            <label htmlFor="tim" style={sx("display:block;font-weight:600;font-size:14px;margin-bottom:6px")}>{t("Tìm BIB hoặc tên")}</label>
            <input id="tim" type="search" placeholder={t("Ví dụ 2041 hoặc Khoa")} value={q} onChange={(e) => { setQ(e.target.value); resetPage(); }} style={sx("width:100%;height:44px;padding:0 14px;background:#fff;border:1px solid #8391A8;border-radius:6px")} />
          </div>
        </div>

        {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
        {board.isError && <ErrorState error={board.error} onRetry={() => board.refetch()} />}

        <div style={sx(`overflow-x:auto;border-top:1px solid #CBD5E1;transition:opacity .2s;opacity:${board.isFetching && board.isPlaceholderData ? 0.55 : 1}`)}>
          <div role="table" aria-label={t("Bảng xếp hạng")} className="lb-table" style={sx("min-width:880px")}>
            <div role="row" className="lb-head" style={sx(`${GRID};padding:12px 20px;font-size:14px;color:#56617A`)}>
              <span role="columnheader">{byChip ? t("Hạng nhóm tuổi") : t("Hạng chung cuộc")}</span>
              <span role="columnheader">BIB</span>
              <span role="columnheader">{t("Họ tên")}</span>
              <span role="columnheader">{t("Nhóm tuổi")}</span>
              <span role="columnheader" style={sx(`font-weight:${byChip ? 500 : 700};color:${byChip ? "#56617A" : "#0F1A36"}`)}>Gun Time</span>
              <span role="columnheader" style={sx(`font-weight:${byChip ? 700 : 500};color:${byChip ? "#0F1A36" : "#56617A"}`)}>Chip Time</span>
              <span role="columnheader">Pace</span>
              <span role="columnheader">{t("Trạng thái")}</span>
            </div>
            {board.isLoading && Array.from({ length: 6 }).map((_, i) => (
              <div key={i} style={sx(`${GRID};padding:12px 20px;border-top:1px solid #EEF2F7`)}>
                {Array.from({ length: 8 }).map((__, j) => <span key={j} className="skeleton" style={sx("height:16px")} />)}
              </div>
            ))}
            {rows.map((r, i) => {
              const st = STATUS_LABEL[r.ttThiDau] ?? [r.ttThiDau, "#3A4663"];
              const rank = byChip ? r.hangNhomTuoi : r.hang ?? r.hangGioiTinh;
              return (
                <div key={`${r.soBIB}-${i}`} role="row" className="race-row lb-row" style={sx(`${GRID};align-items:center;min-height:44px;padding:6px 20px;border-top:1px solid #EEF2F7`)}>
                  <span role="cell" className="lb-rank" style={sx("font-weight:700;font-size:16px;line-height:1.3")}>{rank ?? "–"}</span>
                  <span role="cell" className="lb-bib" style={sx("font-weight:700")}>{r.soBIB ?? "–"}</span>
                  <span role="cell" className="lb-name">
                    {r.soBIB ? (
                      <Link href={`/tra-cuu?giai=${giai}&bib=${r.soBIB}`} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:600")}>{r.hoTen}</Link>
                    ) : (
                      <span style={sx("font-weight:600")}>{r.hoTen}</span>
                    )}
                  </span>
                  <span role="cell" className="lb-age">{r.nhomTuoi ?? "–"}</span>
                  <span role="cell" className="lb-gun" style={sx(`font-weight:${byChip ? 500 : 700}`)}>{fmtDuration(r.gunTimeRoundedSec)}</span>
                  <span role="cell" className="lb-chip" style={sx(`font-weight:${byChip ? 700 : 500}`)}>{fmtDuration(r.chipTimeRoundedSec)}</span>
                  <span role="cell" className="lb-pace">{r.pace ? r.pace.replace(/\s*\/\s*km$/, "") : "–"}</span>
                  <span role="cell" className="lb-st" style={sx(`font-size:13px;font-weight:700;color:${st[1]}`)}>{t(st[0])}</span>
                </div>
              );
            })}
            {board.isSuccess && rows.length === 0 && (
              <div style={sx("padding:40px 20px;text-align:center;color:#3A4663;border-top:1px solid #EEF2F7")}>
                {v ? t("Chưa có VĐV nào khớp với bộ lọc.") : t("Cự ly này chưa công bố kết quả.")}
              </div>
            )}
          </div>
        </div>

        {totalPages > 1 && !bibQuery && (
          <nav aria-label={t("Phân trang")} style={sx("display:flex;align-items:center;gap:12px;margin-top:12px")}>
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} style={pill(false)}>{t("Trước")}</button>
            <span style={sx("font-weight:600")}>{t("Trang {a} / {b}", { a: page, b: totalPages })}</span>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage(page + 1)} style={pill(false)}>{t("Sau")}</button>
          </nav>
        )}

        <p style={sx("margin:14px 0 0;color:#3A4663;font-size:15px;text-wrap:pretty")}>
          {byChip
            ? t("Đang xem hạng nhóm tuổi: xếp theo Chip Time, tính từ lúc VĐV qua thảm Start.")
            : t("Đang xem hạng chung cuộc: xếp theo Gun Time, tính từ lúc bắn súng lệnh. Chọn một nhóm tuổi để xem hạng theo Chip Time.")}{" "}
          {t("VĐV bằng thời gian được xếp cùng hạng, hạng kế tiếp bỏ qua số tương ứng. Thời gian được làm tròn lên giây, Pace được cắt phần lẻ.")}
        </p>
        </>)}
      </main>
    </Shell>
  );
}
