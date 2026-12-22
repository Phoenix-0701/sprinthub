"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import RouteMap from "@/components/RouteMap";
import RoutePath from "@/components/RoutePath";
import ShareBar from "@/components/ShareBar";
import { ErrorState, Shell } from "@/components/ui";
import { coverUrl } from "@/lib/cover";
import { daysUntil, fmtDate, fmtDayMonth, fmtKm, fmtLongDate, fmtMinutes, fmtMoney, fmtNumber, fmtTime } from "@/lib/format";
import { gpxFromDataUrl } from "@/lib/gpx";
import { readRoute } from "@/lib/route-info";
import { activeDistances, feeText, regPhase, sortDistances, usePublicRace, type Distance, type RaceDetail } from "@/lib/races";
import { sx } from "@/lib/sx";
import { spread } from "@/lib/timeline";
import { tr, useT } from "@/lib/i18n";
import { PageBand, RoadSvg, VW, makeRoad, onRoad } from "@/components/Scenery";

/** Đường của trang tuyến: thoải, uốn nhẹ, đi lên về phía Finish. */
const ROUTE_ROAD = makeRoad({ vh: 170, base: 150, rise: 50, wave: 10, near: 24, far: 14 });
const SIGN_SIDE = {
  first: { shift: "-30px", items: "flex-start", text: "left", pole: "0 0 0 29px" },
  middle: { shift: "-50%", items: "center", text: "center", pole: "0" },
  last: { shift: "calc(-100% + 30px)", items: "flex-end", text: "right", pole: "0 29px 0 0" },
} as const;

const h2 = sx("margin:0 0 4px;font-size:17px;font-weight:800");
const sectionStyle = sx("border-top:1px solid #E2E8F0;padding:24px 0 8px;scroll-margin-top:16px");
const dt = sx("font-size:13px;font-weight:600;color:#0F1A36;opacity:.8");
const dd = sx("margin:2px 0 0;font-weight:800");
const small = sx("display:block;font-size:12px;color:#56617A");

export default function RacePage() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const race = usePublicRace(maGiai);
  const { t } = useT();
  return (
    <Shell active="races">
      <PageBand>
        <nav aria-label={t("Đường dẫn")} style={sx("display:flex;gap:6px;align-items:center;min-height:32px;color:#0F1A36;font-weight:600")}>
          <Link href="/giai">{t("Giải chạy")}</Link>
          <span aria-hidden="true">/</span>
          <span>{race.data?.tenGiai ?? "..."}</span>
        </nav>
        {race.data && <RaceHead r={race.data} />}
      </PageBand>
      <main style={sx("max-width:1320px;margin:0 auto;padding:8px clamp(16px,3vw,48px) 56px")}>
        {race.isLoading && <DetailSkeleton />}
        {race.isError && <div style={sx("margin-top:16px")}><ErrorState error={race.error} onRetry={() => race.refetch()} /></div>}
        {race.data && <Detail r={race.data} />}
      </main>
    </Shell>
  );
}

function DetailSkeleton() {
  return (
    <div aria-busy="true" style={sx("margin-top:16px;display:flex;flex-direction:column;gap:16px")}>
      <span className="skeleton" style={sx("width:40%;height:32px")} />
      <span className="skeleton" style={sx("width:100%;height:64px")} />
      <span className="skeleton" style={sx("width:100%;height:220px")} />
    </div>
  );
}

function boxFor(r: RaceDetail) {
  const d = r.thoiGianToChuc ? daysUntil(r.thoiGianToChuc) : null;
  const phase = regPhase(r);
  const key = phase === "open" ? "OPEN_REGISTRATION" : phase === "before" ? "APPROVED" : phase === "closed" ? "CLOSED_REGISTRATION" : r.status;
  switch (key) {
    case "OPEN_REGISTRATION":
      return { chip: d && d > 0 ? tr("Mở đăng ký, còn {d} ngày", { d }) : tr("Mở đăng ký"), chipBg: "#D6F5F0", chipFg: "#00695E", title: feeText(r), body: r.hanDongDangKy ? tr("Đóng đăng ký ngày {date} hoặc khi hết suất.", { date: fmtDate(r.hanDongDangKy) }) : tr("Đăng ký đến khi hết suất."), cta: tr("Đăng ký tham gia"), href: `/giai/${r.maGiai}/dang-ky` };
    case "APPROVED":
      return { chip: tr("Sắp mở đăng ký"), chipBg: "#E2EAFB", chipFg: "#123F8C", title: feeText(r), body: r.hanMoDangKy ? tr("Mở đăng ký ngày {date}.", { date: fmtDate(r.hanMoDangKy) }) : tr("Ban tổ chức sẽ sớm mở đăng ký."), cta: "", href: "" };
    case "CLOSED_REGISTRATION":
      return { chip: tr("Đã đóng đăng ký"), chipBg: "#EEF2F7", chipFg: "#3A4663", title: tr("Hết thời gian đăng ký"), body: tr("Nếu đã đăng ký, hãy xem BIB và QR nhận race-kit trong trang của bạn."), cta: tr("Trang của tôi"), href: "/cua-toi" };
    case "RUNNING":
      return { chip: tr("Đang diễn ra"), chipBg: "#0F1A36", chipFg: "#fff", title: tr("Giải đang chạy"), body: tr("Gõ số BIB để biết người bạn cổ vũ đã qua trạm nào."), cta: tr("Theo dõi trực tiếp"), href: `/tra-cuu?giai=${r.maGiai}` };
    case "FINISHED":
      return { chip: tr("Đã kết thúc"), chipBg: "#EEF2F7", chipFg: "#3A4663", title: tr("Giải đã kết thúc"), body: tr("Xem thứ hạng theo cự ly, giới tính và nhóm tuổi."), cta: tr("Xem bảng xếp hạng"), href: `/ket-qua?giai=${r.maGiai}` };
    default:
      return { chip: tr("Đã hủy"), chipBg: "#FFE9E1", chipFg: "#A8340A", title: tr("Giải đã bị hủy"), body: tr("Ban tổ chức đã hủy giải. VĐV đã đăng ký được thông báo qua email."), cta: "", href: "" };
  }
}

const firstStart = (d: Distance) =>
  d.wave.map((w) => w.gunStartTime ?? w.scheduledStartTime).filter(Boolean).sort()[0] as string | undefined;
const finishCot = (d: Distance) => {
  const t = [...d.tram].sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  return t.length ? t[t.length - 1].gioiHanCotPhut : null;
};

/** Tên giải và bốn thông tin chính, đặt trong dải tiêu đề màu trời. */
function RaceHead({ r }: { r: RaceDetail }) {
  const dists = sortDistances(activeDistances(r.cuLy));
  const { t } = useT();
  return (
    <div className="fade-up race-head">
      <div style={sx("min-width:0")}>
      <h1 id="ten-giai" style={sx("margin:4px 0 0")}>{r.tenGiai}</h1>
      <dl style={sx("margin:16px 0 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr));gap:12px 32px;padding-top:14px;border-top:2px solid #0F1A36")}>
        <div><dt style={dt}>{t("Ngày chạy")}</dt><dd style={dd}>{r.thoiGianToChuc ? fmtLongDate(r.thoiGianToChuc) : t("Chưa công bố")}</dd></div>
        <div><dt style={dt}>{t("Địa điểm")}</dt><dd style={dd}>{r.diaDiem ?? t("Chưa công bố")}</dd></div>
        <div><dt style={dt}>{t("Cự ly")}</dt><dd style={dd}>{dists.map((d) => d.tenCuLy).join(", ") || t("Chưa có")}</dd></div>
        <div><dt style={dt}>{t("Tổ chức")}</dt><dd style={dd}>{r.donViToChuc ?? t("Ban tổ chức")}</dd></div>
      </dl>
      </div>
      <span aria-hidden="true" className="race-cover" style={{ backgroundImage: `url("${coverUrl(r.tenGiai, r.diaDiem)}")` }} />
    </div>
  );
}

function Detail({ r }: { r: RaceDetail }) {
  const dists = sortDistances(activeDistances(r.cuLy));
  const [route, setRoute] = useState(dists[0]?.maCuLy ?? "");
  const st = boxFor(r);
  const { t } = useT();
  const canReg = regPhase(r) === "open";
  const routeDist = dists.find((d) => d.maCuLy === route) ?? dists[0];
  // Nơi xuất phát, các đường đi qua và đích của từng cự ly, đọc từ tệp GPX.
  const routes = useMemo(() => new Map(r.cuLy.map((d) => [d.maCuLy, readRoute(gpxFromDataUrl(d.tepGPX))])), [r]);
  const info = routeDist ? routes.get(routeDist.maCuLy) : null;
  const freeRun = info?.mode === "free";

  // Lịch trình theo tỉ lệ thời gian
  const milestones = [
    r.hanMoDangKy && { iso: r.hanMoDangKy, what: t("Mở đăng ký"), note: "" },
    r.hanDongDangKy && { iso: r.hanDongDangKy, what: t("Đóng đăng ký"), note: t("hoặc sớm hơn nếu hết suất") },
    r.thoiGianToChuc && { iso: r.thoiGianToChuc, what: t("Ngày chạy"), note: r.diaDiem ?? "" },
  ].filter(Boolean) as { iso: string; what: string; note: string }[];
  // Theo tỉ lệ thời gian, rồi giãn để hai mốc cách nhau ít nhất 24% (thẻ + chú thích 130px trên trục 560px).
  const msX = spread(milestones.map((p) => new Date(p.iso).getTime()), 24, 12, 88);

  const waves = dists
    .flatMap((d) => d.wave.map((w) => ({ ...w, dist: d.tenCuLy, at: w.gunStartTime ?? w.scheduledStartTime })))
    .filter((w) => w.at)
    .sort((a, b) => a.at!.localeCompare(b.at!));
  const wA = waves.length ? new Date(waves[0].at!).getTime() : 0;
  const wB = waves.length ? new Date(waves[waves.length - 1].at!).getTime() : 1;
  const wx = (iso: string) => (wB === wA ? 50 : 8 + ((new Date(iso).getTime() - wA) / (wB - wA)) * 84).toFixed(2) + "%";

  const cps = routeDist ? [...routeDist.tram].sort((a, b) => a.sequenceOrder - b.sequenceOrder) : [];
  const stops = cps.map((c) => ({ id: c.id, name: c.name ?? c.checkpointType, km: Number(c.cumulativeDistanceKm), type: c.checkpointType }));
  const free = dists.length > 0 && dists.every((d) => Number(d.lePhi) === 0);
  const L = Number(routeDist?.chieuDaiKm) || Number(cps[cps.length - 1]?.cumulativeDistanceKm) || 1;

  const journey = [
    free
      ? { title: t("Đăng ký"), body: t("Chọn cự ly và điền thông tin. Giải này miễn phí.") }
      : { title: t("Đăng ký, thanh toán"), body: t("Chọn cự ly, điền thông tin, chuyển khoản lệ phí cho ban tổ chức.") },
    { title: t("Nhận số BIB"), body: t("Ban tổ chức duyệt đơn. BIB và QR hiện trong trang cá nhân.") },
    { title: t("Nhận race-kit"), body: t("Đưa QR ở quầy, nhân viên gán chip cho bạn.") },
    { title: t("Chạy"), body: t("Chip tự ghi thời gian khi bạn qua các thảm.") },
    { title: t("Xem kết quả"), body: t("Xem thứ hạng, tải chứng nhận, khiếu nại trong {h} giờ nếu có sai sót.", { h: r.hanKhieuNai }) },
  ];
  const rules = [
    t("Xếp hạng chung cuộc và trao giải top đầu dùng Gun Time; xếp hạng nhóm tuổi dùng Chip Time."),
    t("Người chưa đủ 18 tuổi cần người giám hộ xác nhận khi đăng ký."),
    t("Không đổi BIB cho người khác. Vi phạm có thể bị DSQ."),
    t("Khiếu nại kết quả được gửi đến hết {h} giờ sau khi công bố.", { h: r.hanKhieuNai }),
  ];

  return (
    <>
      <div style={sx("display:flex;flex-wrap:wrap;gap:40px 48px;align-items:flex-start;margin-top:16px")}>
        <div style={sx("flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:40px")}>

          <nav aria-label={t("Các phần của trang giải")} style={sx("margin-top:-16px;overflow-x:auto")}>
            <div style={sx("display:flex;gap:28px;white-space:nowrap")}>
              {[["#culy", "Cự ly, lệ phí"], ["#lich", "Lịch trình"], ["#tuyen", "Tuyến đường"], ["#buoc", "Cách tham gia"], ["#dieule", "Điều lệ"], ["#tin", "Giới thiệu"]].map(([h, l]) => (
                <a key={h} href={h} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:600;text-decoration:none")}>{t(l)}</a>
              ))}
              <Link href={`/ket-qua?giai=${r.maGiai}`} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:600;text-decoration:none")}>{t("Kết quả")}</Link>
            </div>
          </nav>

          <section id="culy" style={sectionStyle}>
            <h2 style={h2}>{t("Cự ly và lệ phí")}</h2>
            {!dists.length && <p style={sx("margin:0;color:#3A4663")}>{t("Ban tổ chức chưa công bố cự ly.")}</p>}
            {dists.map((d) => {
              const start = firstStart(d);
              const way = routes.get(d.maCuLy);
              const ends = way?.mode === "free"
                ? t("Chạy tự do, đủ {km}, đường chạy bất kỳ", { km: fmtKm(d.chieuDaiKm) })
                : way?.start && way.finish
                  ? way.start === way.finish ? t("Xuất phát và về đích tại {a}", { a: way.start }) : t("Từ {a} đến {b}", { a: way.start, b: way.finish })
                  : "";
              return (
                <div key={d.maCuLy} style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;padding:14px 0;border-top:1px solid #E2E8F0")}>
                  <span style={sx("flex:0 0 64px;font-weight:900;font-size:22px")}>{d.tenCuLy}</span>
                  <span style={sx("flex:1 1 70px")}><span style={small}>{t("Xuất phát")}</span><span style={sx("font-weight:600")}>{start ? fmtTime(start) : "–"}</span></span>
                  <span style={sx("flex:1 1 70px")}><span style={small}>COT</span><span style={sx("font-weight:600")}>{fmtMinutes(finishCot(d))}</span></span>
                  <span style={sx("flex:1 1 70px")}><span style={small}>{t("Từ tuổi")}</span><span style={sx("font-weight:600")}>{d.tuoiToiThieu ?? "–"}</span></span>
                  <span style={sx("flex:1 1 90px")}><span style={small}>{t("Sức chứa")}</span><span style={sx("font-weight:600")}>{d.sucChua ? t("{n} suất", { n: fmtNumber(d.sucChua) }) : t("Không giới hạn")}</span></span>
                  <span style={sx("flex:1 1 90px")}><span style={small}>{t("Lệ phí")}</span><span style={sx("font-weight:700")}>{fmtMoney(d.lePhi)}</span></span>
                  {canReg ? (
                    <Link href={`/giai/${r.maGiai}/dang-ky?culy=${d.maCuLy}`} aria-label={t("Đăng ký cự ly {d}", { d: d.tenCuLy })} style={sx("flex:0 0 auto;display:inline-flex;align-items:center;min-height:44px;padding:0 16px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>{t("Đăng ký")}</Link>
                  ) : (
                    <span style={sx("flex:0 0 auto;display:inline-flex;align-items:center;min-height:44px;padding:0 16px;background:#EEF2F7;color:#3A4663;font-weight:700;border-radius:6px")}>{regPhase(r) === "before" ? t("Chưa mở") : t("Đã đóng")}</span>
                  )}
                  {ends && <a href="#tuyen" onClick={() => setRoute(d.maCuLy)} style={sx("flex:1 1 100%;font-size:14px;color:#3A4663;text-underline-offset:3px")}>{ends}</a>}
                </div>
              );
            })}
          </section>

          <section id="lich" style={sectionStyle}>
            <h2 style={sx("margin:0;font-size:17px;font-weight:800")}>{t("Lịch trình")}</h2>
            <p style={sx("margin:2px 0 0;font-size:14px;color:#3A4663")}>{t("Các mốc theo tỉ lệ thời gian, giãn ra khi hai mốc quá gần nhau.")}</p>
            {milestones.length > 0 && (
              <>
                <ol className="ms-h" style={sx("list-style:none;margin:8px 0 0;padding:0;position:relative;height:200px")}>
                  <span aria-hidden="true" className="road-line" style={sx("position:absolute;left:0;right:0;top:96px;height:4px;background:#0F1A36;border-radius:2px")} />
                  {milestones.map((p, i) => (
                    <li key={p.what} className="pin" style={sx(`position:absolute;left:${msX[i].toFixed(2)}%;top:50px;transform:translateX(-50%);text-align:center;width:130px;animation-delay:${0.1 + i * 0.08}s`)}>
                      <span style={sx("display:inline-block;min-width:70px;background:#fff;border-radius:6px 6px 2px 2px;box-shadow:inset 0 0 0 1.5px #0F1A36;overflow:hidden")}>
                        <span style={sx("display:block;height:10px;background:#FF5A1F")} />
                        <span style={sx("display:block;padding:2px 10px 4px;font-weight:900;font-size:18px;line-height:1.2")}>{fmtDayMonth(p.iso)}</span>
                      </span>
                      <span aria-hidden="true" style={sx("display:block;width:3px;height:10px;margin:0 auto;background:#0F1A36")} />
                      <span style={sx("display:block;margin-top:12px;font-size:13px;line-height:1.3;text-wrap:balance")}>
                        <strong style={sx("display:block")}>{p.what}</strong>
                        <span style={sx("color:#3A4663")}>{p.note}</span>
                      </span>
                    </li>
                  ))}
                </ol>
                {/* Điện thoại: xếp dọc theo thứ tự thời gian, không cần giãn. */}
                <ol className="ms-v" style={sx("list-style:none;margin:12px 0 0;padding:0 0 0 14px;border-left:4px solid #0F1A36")}>
                  {milestones.map((p) => (
                    <li key={p.what} style={sx("display:flex;gap:12px;align-items:flex-start;padding:0 0 14px")}>
                      <span style={sx("flex:none;display:inline-block;min-width:64px;background:#fff;box-shadow:inset 0 0 0 1.5px #0F1A36;overflow:hidden;text-align:center")}>
                        <span style={sx("display:block;height:8px;background:#FF5A1F")} />
                        <span style={sx("display:block;padding:2px 8px 4px;font-weight:900;font-size:17px;line-height:1.2")}>{fmtDayMonth(p.iso)}</span>
                      </span>
                      <span style={sx("font-size:14px;line-height:1.35")}>
                        <strong style={sx("display:block")}>{p.what}</strong>
                        <span style={sx("color:#3A4663")}>{p.note}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            )}
            {waves.length > 0 && (
              <>
                <h3 style={sx("margin:40px 0 0;font-size:15px;font-weight:800")}>{t("Sáng ngày chạy, {date}", { date: fmtDayMonth(waves[0].at) })}</h3>
                <div style={sx("overflow-x:auto")}>
                  <ol style={sx("list-style:none;margin:8px 0 0;padding:0;position:relative;height:118px;min-width:560px")}>
                    <span aria-hidden="true" style={sx("position:absolute;left:0;right:0;top:64px;height:4px;background:#E2E8F0;border-radius:2px")} />
                    {waves.map((w) => (
                      <li key={w.id} style={sx(`position:absolute;left:${wx(w.at!)};top:0;transform:translateX(-50%);text-align:center;width:96px`)}>
                        <span style={sx("display:inline-block;min-width:62px;background:#0F1A36;color:#fff;border-radius:6px 6px 2px 2px;overflow:hidden")}>
                          <span style={sx("display:block;height:8px;background:#FF5A1F")} />
                          <span style={sx("display:block;padding:2px 8px 4px;font-weight:900;font-size:16px;line-height:1.2")}>{fmtTime(w.at)}</span>
                        </span>
                        <span aria-hidden="true" style={sx("display:block;width:3px;height:14px;margin:0 auto;background:#0F1A36")} />
                        <span style={sx("display:block;margin-top:8px;font-size:13px;line-height:1.3")}><strong>{w.dist}</strong> <span style={sx("color:#3A4663")}>{w.name}</span></span>
                      </li>
                    ))}
                  </ol>
                </div>
              </>
            )}
          </section>

          <section id="tuyen" style={sectionStyle}>
            <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 12px;margin-bottom:8px")}>
              <h2 style={sx("margin:0;font-size:17px;font-weight:800")}>{t("Tuyến đường")}</h2>
              <div role="group" aria-label={t("Chọn cự ly để xem tuyến")} style={sx("display:flex;gap:6px")}>
                {dists.map((d) => {
                  const on = routeDist?.maCuLy === d.maCuLy;
                  return (
                    <button key={d.maCuLy} type="button" aria-pressed={on} onClick={() => setRoute(d.maCuLy)} style={sx(`min-width:48px;height:44px;padding:0 10px;background:${on ? "#0F1A36" : "#fff"};color:${on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:6px;font-weight:600;cursor:pointer;transition:background-color .15s,color .15s`)}>{d.tenCuLy}</button>
                  );
                })}
              </div>
            </div>
            {routeDist && info && <RoutePath info={info} km={L} />}
            {!freeRun && (<>
            <p style={sx("margin:14px 0 0;font-size:14px;color:#3A4663")}>{t("Các trạm đặt đúng tỉ lệ khoảng cách. COT tính từ giờ xuất phát của wave.")}{routeDist?.tepGPX ? "" : " " + t("Bản đồ chi tiết hiện khi ban tổ chức tải tệp GPX.")}</p>
            {cps.length === 0 ? (
              <p style={sx("margin:12px 0 0;color:#56617A")}>{t("Chưa có trạm nào cho cự ly này.")}</p>
            ) : (
              <div style={sx("overflow-x:auto")}>
                <ol key={routeDist?.maCuLy} style={sx("list-style:none;margin:12px 0 0;padding:0;position:relative;height:170px;min-width:600px")}>
                  <svg aria-hidden="true" viewBox={`0 0 ${VW} ${ROUTE_ROAD.vh}`} preserveAspectRatio="none" style={sx("position:absolute;inset:0;width:100%;height:100%;display:block")}>
                    <path d="M0 150 C300 128 560 140 820 118 C1080 98 1260 100 1440 86 V170 H0Z" fill="#D6F5F0" />
                    <RoadSvg road={ROUTE_ROAD} />
                  </svg>
                  {cps.map((c, i) => {
                    const x = 80 + (VW - 160) * (Number(c.cumulativeDistanceKm) / L);
                    const end = i === 0 || i === cps.length - 1;
                    // Trạm đầu và cuối canh vào trong để tên không bị cắt ở mép hình.
                    const side = cps.length > 1 && i === 0 ? SIGN_SIDE.first : cps.length > 1 && i === cps.length - 1 ? SIGN_SIDE.last : SIGN_SIDE.middle;
                    return (
                      <li key={c.id} className="flag" style={{ ...onRoad(ROUTE_ROAD, x), transform: `translate(${side.shift},-100%)`, display: "flex", flexDirection: "column", alignItems: side.items, textAlign: side.text, width: 120, animationDelay: `${i * 0.06}s` }}>
                        <span style={sx("font-size:12px;line-height:1.3;margin-bottom:4px")}>
                          <strong style={sx("display:block")}>{c.name ?? c.checkpointType}</strong>
                          <span style={sx("color:#3A4663")}>{c.gioiHanCotPhut ? `COT ${fmtMinutes(c.gioiHanCotPhut)}` : c.checkpointType === "START" ? t("Xuất phát") : t("Không có COT")}</span>
                        </span>
                        <span style={sx(`padding:1px 8px;background:${end ? "#0F1A36" : "#fff"};color:${end ? "#fff" : "#0F1A36"};border:2px solid #0F1A36;box-shadow:0 3px 0 ${end ? "#FF5A1F" : "#0F1A36"};font-family:var(--font-display),sans-serif;font-weight:800;font-size:17px;line-height:1.2`)}>{fmtKm(c.cumulativeDistanceKm)}</span>
                        <span aria-hidden="true" style={{ width: 2, margin: side.pole, height: 12, background: "#0F1A36" }} />
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
            </>)}
            {routeDist && <RouteMap key={routeDist.maCuLy} gpx={routeDist.tepGPX} km={L} stops={stops} free={freeRun} />}
          </section>

          <section id="buoc" style={sectionStyle}>
            <h2 style={sx("margin:0 0 36px;font-size:17px;font-weight:800")}>{t("Cách tham gia")}</h2>
            <ol style={sx("list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:48px 24px;position:relative")}>
              {journey.map((j, i) => (
                <li key={j.title} style={sx("border-top:4px solid #0F1A36;padding-top:14px")}>
                  <span aria-hidden="true" style={sx("display:inline-block;min-width:40px;margin-top:-34px;background:#fff;border-radius:5px 5px 2px 2px;box-shadow:inset 0 0 0 1.5px #0F1A36;overflow:hidden;text-align:center;vertical-align:top")}>
                    <span style={sx("display:block;height:7px;background:#FF5A1F")} />
                    <span style={sx("display:block;padding:0 8px 2px;font-weight:900;font-size:16px;line-height:1.3")}>{i + 1}</span>
                  </span>
                  <div style={sx("margin-top:8px;font-weight:800")}>{j.title}</div>
                  <div style={sx("color:#3A4663;font-size:14px;text-wrap:pretty")}>{j.body}</div>
                </li>
              ))}
            </ol>
          </section>

          <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:24px 48px")}>
            <section id="dieule" style={sectionStyle}>
              <h2 style={h2}>{t("Điều lệ tóm tắt")}</h2>
              <ul style={sx("margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px")}>
                {rules.map((x) => <li key={x} style={sx("text-wrap:pretty")}>{x}</li>)}
              </ul>
              {r.dieuLeUrl && (
                <a href={r.dieuLeUrl} target="_blank" rel="noreferrer" style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:600")}>
                  {t("Tải điều lệ đầy đủ")}{r.phienBanDieuLe ? ` (${t("phiên bản {v}", { v: r.phienBanDieuLe })})` : ""}
                </a>
              )}
            </section>
            <section id="tin" style={sectionStyle}>
              <h2 style={h2}>{t("Giới thiệu giải")}</h2>
              <p style={sx("margin:0;white-space:pre-line;text-wrap:pretty")}>{r.moTa ?? t("Ban tổ chức chưa thêm mô tả.")}</p>
              {r.thongTinLienHe && <p style={sx("margin:6px 0 0;color:#3A4663")}>{t("Liên hệ:")} {r.thongTinLienHe}</p>}
              {r.quyMoDuKien ? <p style={sx("margin:6px 0 0;color:#3A4663")}>{t("Quy mô dự kiến: {n} VĐV", { n: fmtNumber(r.quyMoDuKien) })}</p> : null}
            </section>
          </div>
        </div>

        <aside aria-label={t("Đăng ký")} className="fade-up" style={sx("flex:1 1 300px;position:sticky;top:76px;background:#fff;border-radius:6px;box-shadow:inset 0 4px 0 #FF5A1F,inset 0 0 0 1px #E2E8F0;padding:24px")}>
          <span style={sx(`display:inline-block;padding:2px 8px;background:${st.chipBg};color:${st.chipFg};font-size:12px;font-weight:600;border-radius:3px`)}>{st.chip}</span>
          <div style={sx("margin-top:10px;font-size:22px;font-weight:800;line-height:1.3")}>{st.title}</div>
          <p style={sx("margin:4px 0 16px;color:#3A4663;text-wrap:pretty")}>{st.body}</p>
          {st.href && (
            <Link href={st.href} style={sx("display:flex;align-items:center;justify-content:center;min-height:48px;background:#FF5A1F;color:#0F1A36;font-weight:800;font-size:15px;text-decoration:none;border-radius:6px")}>{st.cta}</Link>
          )}
          <ShareBar r={r} />
        </aside>
      </div>
      {st.href && (
        <div className="show-sm" style={sx("position:sticky;bottom:0;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;margin:0 calc(-1 * clamp(16px,3vw,48px));background:#fff;border-top:1px solid #E2E8F0")}>
          <span style={sx("font-weight:700")}>{st.title}</span>
          <Link href={st.href} style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 18px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>{st.cta}</Link>
        </div>
      )}
    </>
  );
}
