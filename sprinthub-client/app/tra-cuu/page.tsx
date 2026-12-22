"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import AchievementCard from "@/components/AchievementCard";
import RouteMap from "@/components/RouteMap";
import { ErrorState, Shell } from "@/components/ui";
import { fmtDate, fmtDuration, fmtKm, fmtNumber, fmtTime, fmtTimeSec, pace } from "@/lib/format";
import { gpxFromDataUrl } from "@/lib/gpx";
import { readRoute } from "@/lib/route-info";
import { usePublicRace, usePublicRaces } from "@/lib/races";
import { STATUS_LABEL, useProgress } from "@/lib/results";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";

export default function Page() {
  return (
    <Suspense>
      <LookupPage />
    </Suspense>
  );
}

function LookupPage() {
  const router = useRouter();
  const { t } = useT();
  const params = useSearchParams();
  const live = usePublicRaces({ status: "RUNNING" });
  const done = usePublicRaces({ status: "FINISHED" });
  const races = useMemo(() => [...(live.data?.items ?? []), ...[...(done.data?.items ?? [])].reverse()], [live.data, done.data]);
  const [giaiPick, setGiai] = useState(params.get("giai") ?? "");
  const giai = giaiPick || races[0]?.maGiai || "";
  const [bib, setBib] = useState(params.get("bib") ?? "");
  const [shown, setShown] = useState({ giai: params.get("giai") ?? "", bib: params.get("bib") ?? "" });


  const search = (e?: React.FormEvent) => {
    e?.preventDefault();
    setShown({ giai, bib });
    router.replace(`/tra-cuu?giai=${encodeURIComponent(giai)}&bib=${encodeURIComponent(bib)}`, { scroll: false });
  };

  const shownGiai = shown.giai || (shown.bib ? giai : "");
  const prog = useProgress(shownGiai, shown.bib);
  const race = usePublicRace(shownGiai || undefined);
  const loadingRaces = live.isLoading || done.isLoading;

  return (
    <Shell active="lookup" hideSearch>
      <section aria-label={t("Tra cứu")} style={sx("background:#fff;border-bottom:1px solid #E2E8F0")}>
        <form onSubmit={search} style={sx("max-width:1320px;margin:0 auto;padding:20px clamp(16px,3vw,48px);display:flex;flex-wrap:wrap;gap:12px 16px;align-items:flex-end")}>
          <div style={sx("flex:3 1 280px")}>
            <label htmlFor="giai" style={sx("display:block;font-weight:600;font-size:13px;margin-bottom:3px")}>{t("Giải chạy")}</label>
            <select id="giai" value={giai} onChange={(e) => setGiai(e.target.value)} style={sx("width:100%;height:44px;padding:0 36px 0 10px;background:#fff;border:1px solid #8391A8;border-radius:6px")}>
              {loadingRaces && <option value="">{t("Đang tải...")}</option>}
              {!loadingRaces && !races.length && <option value="">{t("Chưa có giải nào đang diễn ra hoặc đã kết thúc")}</option>}
              {races.map((r) => (
                <option key={r.maGiai} value={r.maGiai}>{r.tenGiai}{r.status === "RUNNING" ? ` (${t("đang diễn ra")})` : ""}</option>
              ))}
            </select>
          </div>
          <div style={sx("flex:1 1 140px")}>
            <label htmlFor="bib" style={sx("display:block;font-weight:600;font-size:13px;margin-bottom:3px")}>{t("Số BIB")}</label>
            <input id="bib" inputMode="numeric" autoComplete="off" value={bib} onChange={(e) => setBib(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 10))} style={sx("width:100%;height:44px;padding:0 12px;background:#fff;border:1px solid #8391A8;border-radius:6px;font-weight:600")} />
          </div>
          <button type="submit" disabled={!giai || !bib} style={sx("flex:0 0 auto;min-height:44px;padding:0 22px;background:#FF5A1F;color:#0F1A36;border:none;border-radius:6px;font-weight:800;cursor:pointer")}>{t("Tra cứu")}</button>
          <Link href={giai ? `/ket-qua?giai=${giai}` : "/ket-qua"} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:600")}>{t("Xem bảng xếp hạng")}</Link>
        </form>
      </section>

      <main style={sx("max-width:1320px;margin:0 auto;padding:32px clamp(16px,3vw,48px) 56px;display:flex;flex-direction:column;gap:32px")}>
        {!shown.bib && (
          <div style={sx("padding:40px 16px;border-top:1px solid #E2E8F0;border-bottom:1px solid #E2E8F0;text-align:center;color:#3A4663")}>
            <div style={sx("font-weight:700;font-size:16px;color:#0F1A36")}>{t("Nhập số BIB để theo dõi")}</div>
            <p style={sx("margin:4px 0 0")}>{t("Chọn giải, gõ số trên áo của VĐV. Không cần đăng nhập.")}</p>
          </div>
        )}
        {prog.isLoading && shown.bib && (
          <div aria-busy="true" style={sx("display:flex;flex-direction:column;gap:16px")}>
            <span className="skeleton" style={sx("width:40%;height:30px")} />
            <span className="skeleton" style={sx("width:100%;height:96px")} />
          </div>
        )}
        {prog.isError && <ErrorState error={prog.error} onRetry={() => prog.refetch()} />}
        {prog.data?.trangThai === "CHUA_MO" && (
          <div role="status" style={sx("padding:40px 16px;border-top:1px solid #E2E8F0;border-bottom:1px solid #E2E8F0;text-align:center")}>
            <div style={sx("font-weight:700;font-size:16px")}>{t("Chưa theo dõi được")}</div>
            <p style={sx("margin:4px 0 0;color:#3A4663")}>{prog.data.message}</p>
          </div>
        )}
        {prog.data && prog.data.trangThai !== "CHUA_MO" && <Result p={prog.data} race={race.data} />}
      </main>
    </Shell>
  );
}

type Found = Exclude<NonNullable<ReturnType<typeof useProgress>["data"]>, { trangThai: "CHUA_MO" }>;

function Result({ p, race }: { p: Found; race?: ReturnType<typeof usePublicRace>["data"] }) {
  const dist = race?.cuLy.find((d) => d.maCuLy === p.maCuLy);
  const { t } = useT();
  const mats = [...(dist?.tram ?? [])]
    .sort((a, b) => a.sequenceOrder - b.sequenceOrder)
    .map((c) => ({ id: c.id, name: c.name ?? c.checkpointType, km: Number(c.cumulativeDistanceKm), type: c.checkpointType }));
  const freeRun = readRoute(gpxFromDataUrl(dist?.tepGPX))?.mode === "free";
  const passed = new Map(p.mocQuaTram.map((m) => [m.maTram, m]));
  // Nếu chưa có danh sách trạm (giải đã ẩn), dùng các mốc đã qua.
  const rail = mats.length ? mats : p.mocQuaTram.map((m) => ({ id: m.maTram, name: m.tenTram ?? m.loaiTram, km: m.km }));
  const L = Number(p.chieuDaiKm) || rail[rail.length - 1]?.km || 1;
  const done = p.trangThai !== "TAM_THOI";
  const finished = p.trangThai !== "TAM_THOI" && p.ttThiDau === "FINISHED";
  const last = [...p.mocQuaTram].sort((a, b) => a.thuTu - b.thuTu).pop();
  const left = Math.max(0, L - Number(p.daQuaKm));
  const progressText = !last
    ? t("Chưa qua trạm nào")
    : last.loaiTram === "FINISH"
      ? t("Đã về đích")
      : t("Đã qua {cp}, đang trên đường", { cp: last.tenTram ?? last.loaiTram });

  const official = p.trangThai === "CHINH_THUC" || p.trangThai === "DA_CAP_NHAT";
  const chip = official
    ? p.trangThai === "DA_CAP_NHAT"
      ? { text: t("Đã cập nhật, phiên bản {v}", { v: p.version.versionNumber }), bg: "#E2EAFB", fg: "#123F8C" }
      : { text: t("Kết quả chính thức"), bg: "#D6F5F0", fg: "#00695E" }
    : p.choXacMinh
      ? { text: t("Đang chờ xác minh"), bg: "#FCEFC9", fg: "#7A4E00" }
      : { text: t("Tạm thời, có thể đổi đến khi công bố"), bg: "#FCEFC9", fg: "#7A4E00" };

  const ordered = [...p.mocQuaTram].sort((a, b) => a.thuTu - b.thuTu);
  const logs = rail.map((m) => {
    const hit = passed.get(m.id);
    const idx = ordered.findIndex((x) => x.maTram === m.id);
    const prev = idx > 0 ? ordered[idx - 1] : null;
    const segSec = hit && prev ? (new Date(hit.quaLuc).getTime() - new Date(prev.quaLuc).getTime()) / 1000 : null;
    const segKm = hit && prev ? hit.km - prev.km : null;
    return {
      name: m.name,
      at: hit ? fmtTimeSec(hit.quaLuc) : t("Chưa qua"),
      km: fmtKm(m.km),
      seg: segKm !== null ? fmtKm(Number(segKm.toFixed(2))) : hit ? t("Xuất phát") : "–",
      segTime: segSec !== null ? fmtDuration(segSec) : "–",
      pace: segSec !== null && segKm ? pace(segSec, segKm) : "–",
      color: hit ? "#0F1A36" : "#56617A",
    };
  });
  const st = official ? STATUS_LABEL[p.ttThiDau] : null;

  return (
    <>
      <section className="fade-up" style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;border-top:1px solid #E2E8F0;padding:16px 0 8px")}>
        <h1 style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3")}>{p.hoTen}</h1>
        <span style={sx("color:#3A4663")}>BIB {p.soBIB}, {p.cuLy}{race ? `, ${race.tenGiai}` : ""}</span>
        <span style={sx(`margin-left:auto;display:inline-flex;align-items:center;gap:6px;padding:3px 9px;background:${chip.bg};color:${chip.fg};border-radius:3px;font-size:13px;font-weight:600`)}>
          {!done && <span className="blink" aria-hidden="true" style={sx("width:7px;height:7px;border-radius:50%;background:#D9912B")} />}
          {chip.text}
        </span>
      </section>

      <section aria-label={t("Tiến trình trên đường chạy")} style={sx("border-top:1px solid #E2E8F0;padding:16px 0 8px")}>
        <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 16px;font-weight:600")}>
          <span>{progressText}</span>
          <span style={sx("color:#3A4663;font-weight:500")}>{last?.loaiTram === "FINISH" ? t("{km} hoàn thành", { km: fmtKm(L) }) : t("Còn khoảng {km}", { km: fmtKm(Number(left.toFixed(1))) })}</span>
        </div>
        <div className="rail-scroll" style={sx("overflow-x:auto")}>
          <ol style={sx("list-style:none;margin:16px 0 0;padding:0 0 4px;position:relative;display:grid;min-width:560px")}>
            <span aria-hidden="true" style={sx("position:absolute;left:56px;right:56px;top:52px;height:4px;background:#E2E8F0;border-radius:2px")} />
            <span aria-hidden="true" className="road-line" style={sx(`position:absolute;left:56px;width:calc((100% - 112px) * ${Math.min(1, Number(p.daQuaKm) / L).toFixed(4)});top:52px;height:4px;background:#FF5A1F;border-radius:2px`)} />
            {rail.map((m, i) => {
              const on = passed.has(m.id);
              return (
                <li key={m.id} className="pin" style={sx(`grid-area:1/1;position:relative;left:calc(56px + (100% - 112px) * ${(m.km / L).toFixed(4)});transform:translateX(-50%);text-align:center;width:100px;animation-delay:${i * 0.08}s`)}>
                  <span style={sx(`display:inline-block;min-width:60px;background:#fff;border-radius:6px 6px 2px 2px;box-shadow:inset 0 0 0 1.5px ${on ? "#0F1A36" : "#8391A8"};overflow:hidden`)}>
                    <span style={sx(`display:block;height:9px;background:${on ? "#0F1A36" : "#fff"}`)} />
                    <span style={sx(`display:block;padding:1px 8px 3px;font-weight:900;font-size:15px;line-height:1.25;color:${on ? "#0F1A36" : "#3A4663"}`)}>km {fmtNumber(m.km.toFixed(2))}</span>
                  </span>
                  <span aria-hidden="true" style={sx(`display:block;width:3px;height:6px;margin:0 auto;background:${on ? "#0F1A36" : "#CBD5E1"}`)} />
                  <span style={sx("display:block;margin-top:12px;font-size:13px;line-height:1.3")}>
                    <strong style={sx(`display:block;color:${on ? "#0F1A36" : "#3A4663"}`)}>{m.name}</strong>
                    <span style={sx("color:#3A4663")}>{on ? fmtTime(passed.get(m.id)!.quaLuc) : t("chưa qua")}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <section aria-label={t("Chỉ số")} style={sx("display:flex;flex-wrap:wrap;gap:16px 48px;padding:4px 0 8px")}>
        <Stat label={last && last.loaiTram !== "FINISH" ? t("{m} tới {cp}", { m: "Gun Time", cp: last.tenTram ?? "" }) : "Gun Time"} value={fmtDuration(p.gunTimeRoundedSec)} note={t("Tính từ súng lệnh, xếp hạng chung cuộc")} />
        <Stat label={last && last.loaiTram !== "FINISH" ? t("{m} tới {cp}", { m: "Chip Time", cp: last.tenTram ?? "" }) : "Chip Time"} value={fmtDuration(p.chipTimeRoundedSec)} note={t("Thời gian thực của bạn, xếp hạng nhóm tuổi")} />
        <Stat label={t("Pace trung bình")} value={p.pace ? p.pace.replace(/\s*\/\s*km$/, "") : "–"} note={t("Phút mỗi km")} />
        {official && <Stat label={t("Hạng chung cuộc")} value={p.hangGioiTinh ? `#${p.hangGioiTinh}` : "–"} note={t("{d}, theo giới tính, Gun Time", { d: p.cuLy })} />}
        {official && <Stat label={t("Hạng nhóm tuổi")} value={p.hangNhomTuoi ? `#${p.hangNhomTuoi}` : "–"} note={t("Theo Chip Time")} />}
        {st && official && <Stat label={t("Trạng thái")} value={t(st[0])} note={p.version.publishedAt ? t("Công bố {date}", { date: fmtDate(p.version.publishedAt) }) : ""} color={st[1]} />}
      </section>

      {official && p.ttThiDau === "FINISHED" && race && (
        <AchievementCard
          maGiai={p.maGiai} race={race.tenGiai} place={race.diaDiem} date={race.thoiGianToChuc} dist={p.cuLy} bib={p.soBIB} name={p.hoTen}
          chip={p.chipTimeRoundedSec} gun={p.gunTimeRoundedSec} pace={p.pace} rank={p.hangGioiTinh} ageRank={p.hangNhomTuoi}
        />
      )}

      {dist?.tepGPX && (
        <section aria-labelledby="ban-do" style={sx("border-top:1px solid #E2E8F0;padding:16px 0 8px")}>
          <h2 id="ban-do" style={sx("margin:0;font-size:17px;font-weight:800")}>{t(finished ? "Tuyến đã chạy" : "Vị trí trên bản đồ")}</h2>
          <p style={sx("margin:2px 0 0;font-size:14px;color:#3A4663")}>{finished ? t("Biển số áo đặt ở vạch đích.") : last ? t("Vị trí là trạm gần nhất chip đã ghi, không phải định vị GPS.") : t("Vị trí hiện sau khi VĐV qua thảm Start.")}</p>
          <RouteMap gpx={dist.tepGPX} km={L} stops={mats} free={freeRun} runner={last ? { km: Number(p.daQuaKm), label: p.soBIB } : undefined} />
        </section>
      )}

      <section style={sx("border-top:1px solid #E2E8F0;padding:16px 0 8px")}>
        <h2 style={sx("margin:0 0 4px;font-size:17px;font-weight:800")}>{t("Nhật ký qua trạm")}</h2>
        <div style={sx("overflow-x:auto")}>
          <div role="table" aria-label={t("Nhật ký qua trạm")} style={sx("min-width:560px")}>
            <div role="row" style={sx("display:grid;grid-template-columns:0.9fr 1.1fr 0.9fr 1fr 1.1fr 0.9fr;gap:12px;padding:6px 0;font-size:13px;color:#56617A;border-top:1px solid #EEF2F7")}>
              <span role="columnheader">{t("Trạm")}</span><span role="columnheader">{t("Giờ đi qua")}</span><span role="columnheader">Km</span><span role="columnheader">{t("Đoạn vừa chạy")}</span><span role="columnheader">{t("Thời gian đoạn")}</span><span role="columnheader">{t("Pace đoạn")}</span>
            </div>
            {logs.map((l) => (
              <div key={l.name + l.km} role="row" style={sx(`display:grid;grid-template-columns:0.9fr 1.1fr 0.9fr 1fr 1.1fr 0.9fr;gap:12px;padding:8px 0;border-top:1px solid #EEF2F7;color:${l.color}`)}>
                <span role="rowheader" style={sx("font-weight:700")}>{l.name}</span>
                <span role="cell">{l.at}</span><span role="cell">{l.km}</span><span role="cell">{l.seg}</span><span role="cell">{l.segTime}</span><span role="cell">{l.pace}</span>
              </div>
            ))}
          </div>
        </div>
        <p style={sx("margin:6px 0;font-size:13px;color:#56617A")}>{t("Trang này chỉ hiện tên, BIB và thành tích. Số điện thoại, email và ngày sinh không hiển thị công khai.")}{!done ? " " + t("Dữ liệu tự cập nhật mỗi 30 giây.") : ""}</p>
      </section>
    </>
  );
}

function Stat({ label, value, note, color }: { label: string; value: string; note: string; color?: string }) {
  return (
    <div className="fade-up" style={sx("min-width:120px")}>
      <div style={sx("color:#56617A;font-size:13px")}>{label}</div>
      <div style={sx(`font-weight:700;font-size:26px;line-height:1.25;color:${color ?? "#0F1A36"}`)}>{value}</div>
      <div style={sx("font-size:13px;color:#56617A")}>{note}</div>
    </div>
  );
}
