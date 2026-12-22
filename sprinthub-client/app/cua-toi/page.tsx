"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { GoogleButton } from "@/components/GoogleButton";
import { DisputeForm, MyDisputes } from "@/components/RunnerDisputes";
import { ErrorState, Notice, RowSkeleton, Shell, fieldErr, inputStyle, labelStyle } from "@/components/ui";
import { api, apiBlob, errorText, saveBlob } from "@/lib/api";
import { changePassword, forgotPassword, linkGoogle, logout, passwordRules } from "@/lib/auth";
import { fmtDate, fmtDuration, fmtKm, fmtLongDate, fmtTime, pace } from "@/lib/format";
import type { RaceDetail } from "@/lib/races";
import { STATUS_LABEL } from "@/lib/results";
import {
  canPay, orderState, updateProfile, useMyRegistrations, useProfile, useRegistrationDetails,
  type Registration, type RegistrationDetail,
} from "@/lib/registrations";
import { useSession, type Profile } from "@/lib/session";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";
import { PageBand } from "@/components/Scenery";

type TabKey = "races" | "results" | "profile";
const TABS: [TabKey, string][] = [["races", "Giải của tôi"], ["results", "Kết quả và chứng nhận"], ["profile", "Hồ sơ và tài khoản"]];

const chip = (bg: string, fg: string) => sx(`font-variant-numeric:tabular-nums;font-size:13px;font-weight:700;padding:5px 8px;background:${bg};color:${fg};border-radius:4px;white-space:nowrap`);
const btnOrange = sx("min-height:44px;padding:0 20px;background:#FF5A1F;color:#0F1A36;border:none;border-radius:6px;font:inherit;font-weight:800;cursor:pointer");
const btnOutline = sx("min-height:44px;padding:0 18px;background:transparent;color:#0F1A36;border:1.5px solid #0F1A36;border-radius:6px;font:inherit;font-weight:700;cursor:pointer");
const btnNavy = sx("min-height:44px;padding:0 18px;background:#0F1A36;color:#fff;border:none;border-radius:6px;font:inherit;font-weight:700;cursor:pointer");

export default function Page() {
  return (
    <Suspense>
      <MyPage />
    </Suspense>
  );
}

/** Một đơn kèm chi tiết và giải chạy tương ứng. */
type Item = { o: Registration; d?: RegistrationDetail; race?: RaceDetail };

function MyPage() {
  const s = useSession();
  const { t } = useT();
  const router = useRouter();
  const params = useSearchParams();
  const tab = (TABS.find((x) => x[0] === params.get("tab"))?.[0] ?? "races") as TabKey;
  const setTab = (k: TabKey) => router.replace(k === "races" ? "/cua-toi" : `/cua-toi?tab=${k}`, { scroll: false });

  useEffect(() => {
    if (s === null) router.replace("/dang-nhap?next=/cua-toi");
  }, [s, router]);

  const isRunner = !!s?.user.roles.includes("RUNNER");
  const list = useMyRegistrations(isRunner);
  const orders = useMemo(() => list.data?.items ?? [], [list.data]);
  const details = useRegistrationDetails(orders.map((o) => o.maDangKy));
  const raceIds = useMemo(() => [...new Set(orders.map((o) => o.maGiai))], [orders]);
  const races = useQueries({
    queries: raceIds.map((id) => ({
      queryKey: ["public-race", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<RaceDetail>(`/public/races/${id}`, { auth: false, signal }),
      retry: false,
    })),
  });
  const items: Item[] = orders.map((o, i) => ({
    o,
    d: details[i]?.data,
    race: races[raceIds.indexOf(o.maGiai)]?.data,
  }));

  const first = (s?.user.hoTen ?? "").trim().split(/\s+/).slice(-2).join(" ");

  return (
    <Shell>
      <PageBand>
        <h1 style={sx("margin:0")}>{s ? <>{t("Chào")} <span style={sx("color:#fff;text-shadow:0 3px 0 #0F1A36")}>{first}</span></> : " "}</h1>
      </PageBand>
      <main style={sx("max-width:1320px;margin:0 auto;padding:8px clamp(16px,3vw,48px) 56px")}>
        <div role="tablist" className="tabs" aria-label={t("Các mục trang cá nhân")} style={sx("display:flex;gap:12px;margin-top:12px;border-bottom:1px solid #E2E8F0;overflow-x:auto;white-space:nowrap")}>
          {TABS.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={sx(`min-height:48px;padding:0;background:none;border:none;border-bottom:3px solid ${tab === k ? "#FF5A1F" : "transparent"};color:#0F1A36;font:inherit;font-weight:${tab === k ? 700 : 500};cursor:pointer;transition:border-color .2s`)}>
              {t(l)}
            </button>
          ))}
        </div>

        {s && tab !== "profile" && !isRunner && (
          <div style={sx("margin-top:16px;max-width:640px")}><Notice tone="info">{t("Tài khoản này không có vai trò vận động viên nên không có đơn đăng ký giải.")}</Notice></div>
        )}
        {s && isRunner && tab === "races" && (list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <RowSkeleton n={3} /> : <Races items={items} />)}
        {s && isRunner && tab === "results" && (list.isPending ? <RowSkeleton n={2} /> : <Results items={items} />)}
        {s && tab === "profile" && <ProfileTab />}
      </main>
    </Shell>
  );
}

/* ---------------- Giải của tôi ---------------- */

function distName(it: Item) {
  return it.race?.cuLy.find((c) => c.maCuLy === it.d?.maCuLy)?.tenCuLy ?? "";
}

/** Đơn nổi bật: đơn đã duyệt của giải sắp tới gần nhất, nếu không thì đơn mới nhất còn hiệu lực. */
function pickFeatured(items: Item[]) {
  const live = items.filter((it) => !["REJECTED", "CANCELED"].includes(it.o.ttDuyet) && !["CANCELED", "REFUNDED"].includes(it.o.ttThanhToan));
  const upcoming = live
    .filter((it) => it.race?.thoiGianToChuc && !["FINISHED", "CANCELLED"].includes(it.race.status))
    .sort((a, b) => (a.race!.thoiGianToChuc! < b.race!.thoiGianToChuc! ? -1 : 1));
  return upcoming.find((it) => it.o.ttDuyet === "APPROVED") ?? upcoming[0] ?? live[0] ?? null;
}

function Races({ items }: { items: Item[] }) {
  const { t } = useT();
  if (!items.length)
    return (
      <div className="fade-up" style={sx("margin-top:24px;max-width:560px")}>
        <h2 style={sx("margin:0;font-size:17px;font-weight:800")}>{t("Bạn chưa đăng ký giải nào")}</h2>
        <p style={sx("margin:4px 0 16px;color:#3A4663")}>{t("Tìm một giải hợp với bạn, đăng ký và thanh toán trong vài phút.")}</p>
        <Link href="/giai" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 24px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>{t("Tìm giải chạy")}</Link>
      </div>
    );
  const featured = pickFeatured(items);
  const others = items.filter((it) => it !== featured);
  return (
    <div className="fade-up" style={sx("display:flex;flex-wrap:wrap;gap:12px 48px;margin-top:12px")}>
      {featured && <Ticket it={featured} />}
      <div style={sx("flex:1 1 360px;min-width:0")}>
        {featured && <NextSteps it={featured} />}
        {others.map((it) => <OrderRow key={it.o.maDangKy} it={it} />)}
      </div>
    </div>
  );
}

/** Giải đã kết thúc thì không còn nhận race-kit hay hẹn xuất phát nữa. */
const DONE_NOTE = "Giải đã kết thúc. Xem kết quả ở mục Kết quả và chứng nhận.";

function Ticket({ it }: { it: Item }) {
  const { o, d, race } = it;
  const done = race?.status === "FINISHED";
  const qr = o.ttDuyet === "APPROVED" && !done ? d?.maQR : null;
  const { t } = useT();
  return (
    <article style={sx("flex:1 1 360px;min-width:0;max-width:560px;align-self:flex-start;position:relative;background:#fff;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden")}>
      <div style={sx("display:flex;justify-content:space-between;gap:12px;padding:14px 28px;background:#FF5A1F;font-variant-numeric:tabular-nums;font-size:13px;font-weight:700;text-transform:uppercase")}>
        <Link href={`/giai/${o.maGiai}`} style={sx("text-decoration:none")}>{race?.tenGiai ?? t("Giải chạy")}</Link>
        <span>{distName(it)}</span>
      </div>
      <div style={sx(`padding:8px 24px 16px;font-weight:800;font-size:88px;line-height:1.05;text-align:center;color:${o.soBib ? "#0F1A36" : "#8391A8"}`)}>{o.soBib ?? "BIB ?"}</div>
      <div style={sx("border-top:2px dashed #CBD5E1;margin:0 16px")} />
      <div style={sx("display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:18px 28px 24px")}>
        {qr ? (
          <div role="img" aria-label={t("Mã QR để nhận race-kit")} style={sx("padding:8px;background:#fff;border:1px solid #E2E8F0;flex:none")}>
            <QRCodeSVG value={qr} size={126} fgColor="#0F1A36" level="M" />
          </div>
        ) : (
          <div aria-hidden="true" style={sx("width:144px;height:144px;flex:none;display:grid;place-items:center;border:1px dashed #CBD5E1;color:#8391A8;font-weight:700;font-size:13px;text-align:center")}>{done ? t("Giải đã kết thúc") : <>{t("QR hiện sau")}<br />{t("khi duyệt")}</>}</div>
        )}
        <div style={sx("flex:1 1 180px")}>
          <div style={sx("font-weight:700")}>{t("QR nhận race-kit")}</div>
          <div style={sx("color:#3A4663;font-size:15px;text-wrap:pretty")}>
            {qr ? t("Đưa mã này cho nhân viên tại quầy, kèm giấy tờ tùy thân. Không chia sẻ mã cho người lạ.") : done ? t(DONE_NOTE) : orderState(o)[3]}
          </div>
        </div>
      </div>
    </article>
  );
}

function NextSteps({ it }: { it: Item }) {
  const { o, d, race } = it;
  const paid = o.ttThanhToan === "PAID";
  const approved = o.ttDuyet === "APPROVED";
  const kit = o.ttNhanRaceKit === "RACE_KIT_COLLECTED";
  const started = race ? ["RUNNING", "FINISHED"].includes(race.status) : false;
  const finished = race?.status === "FINISHED";
  const waveTime = d?.wave?.scheduledStartTime;
  const { t } = useT();
  // 1 = xong, 2 = đang làm, 0 = chưa tới
  const steps: { title: string; body: string; ok: 0 | 1 | 2 }[] = [
    { title: t("Đăng ký và thanh toán"), body: paid ? t("Đã thanh toán") : orderState(o)[3], ok: paid ? 1 : 2 },
    { title: t("Được duyệt, cấp BIB"), body: approved ? (o.soBib ? `BIB ${o.soBib}` : t("Đã duyệt, chờ cấp số")) : t("Ban tổ chức duyệt sau khi nhận lệ phí"), ok: approved && o.soBib ? 1 : paid ? 2 : 0 },
    { title: t("Nhận race-kit"), body: kit ? t("Đã nhận") : t("Mang QR đến quầy trước ngày chạy"), ok: kit ? 1 : approved ? 2 : 0 },
    {
      title: t("Xuất phát"),
      body: [race?.thoiGianToChuc ? fmtLongDate(race.thoiGianToChuc) : "", waveTime ? fmtTime(waveTime) : "", d?.wave?.name ?? ""].filter(Boolean).join(", ") || t("Chưa công bố"),
      ok: started ? 1 : kit ? 2 : 0,
    },
    { title: t("Xem kết quả, tải chứng nhận"), body: finished ? t("Kết quả đã có ở mục Kết quả và chứng nhận") : t("Sau khi ban tổ chức công bố"), ok: finished ? 2 : 0 },
  ];
  return (
    <>
      <h2 style={sx("margin:0;font-size:17px;font-weight:800;line-height:1.3")}>{t("Việc tiếp theo của bạn")}</h2>
      <ol style={sx("list-style:none;margin:16px 0 0;padding:0;position:relative")}>
        <span aria-hidden="true" style={sx("position:absolute;left:21px;top:14px;bottom:28px;width:4px;background:#E2E8F0;border-radius:2px")} />
        {steps.map((x, i) => {
          const ink = x.ok ? "#0F1A36" : "#3A4663";
          return (
            <li key={x.title} className="fade-up" aria-current={x.ok === 2 ? "step" : undefined} style={{ ...sx("position:relative;display:flex;gap:18px;align-items:flex-start;padding:0 0 22px"), animationDelay: `${i * 60}ms` }}>
              <span aria-hidden="true" style={sx(`flex:none;display:inline-block;width:46px;background:#fff;border-radius:5px 5px 2px 2px;box-shadow:${x.ok ? "inset 0 0 0 1.5px #0F1A36" : "inset 0 0 0 1.5px #8391A8"};overflow:hidden;text-align:center`)}>
                <span style={sx(`display:block;height:8px;background:${x.ok === 1 ? "#0F1A36" : x.ok === 2 ? "#FF5A1F" : "#CBD5E1"}`)} />
                <span style={sx(`display:block;padding:1px 0 3px;font-weight:900;font-size:16px;line-height:1.3;color:${ink}`)}>{i + 1}</span>
              </span>
              <span style={sx("padding-top:2px")}>
                <span style={sx(`display:block;font-weight:${x.ok === 2 ? 700 : 500};color:${ink}`)}>{x.title}</span>
                <span style={sx("display:block;color:#3A4663;font-size:14px")}>{x.body}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {canPay(o) && (
        <Link href={`/giai/${o.maGiai}/dang-ky?don=${o.maDangKy}`} style={sx("display:inline-flex;align-items:center;min-height:44px;margin-bottom:12px;padding:0 20px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>{t("Thanh toán ngay")}</Link>
      )}
    </>
  );
}

function OrderRow({ it }: { it: Item }) {
  const { o, race } = it;
  const [code, bg, fg, body] = orderState(o);
  const { t } = useT();
  return (
    <div style={sx("margin-top:4px;padding:14px 0;border-top:1px solid #E2E8F0")}>
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 16px;align-items:center")}>
        <Link href={`/giai/${o.maGiai}`} style={sx("font-weight:700;text-decoration:none")}>{[race?.tenGiai ?? t("Giải chạy"), distName(it)].filter(Boolean).join(", ")}</Link>
        <span style={chip(bg, fg)}>{code}</span>
      </div>
      <p style={sx("margin:6px 0 0;color:#3A4663;font-size:15px")}>
        {race?.status === "FINISHED" && o.ttDuyet === "APPROVED" ? t(DONE_NOTE) : body}
        {race?.thoiGianToChuc ? " " + t("Ngày chạy {date}.", { date: fmtDate(race.thoiGianToChuc) }) : ""}
      </p>
      {canPay(o) && (
        <Link href={`/giai/${o.maGiai}/dang-ky?don=${o.maDangKy}`} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:700")}>
          {t("Thanh toán, giữ chỗ đến {time}", { time: fmtTime(o.paymentExpiresAt) })}
        </Link>
      )}
    </div>
  );
}

/* ---------------- Kết quả và chứng nhận ---------------- */

function Results({ items }: { items: Item[] }) {
  const rows = items
    .map((it) => ({ it, r: it.d?.ketQua.find((k) => k.leaderboardVersion.status === "PUBLISHED") ?? null }))
    .filter((x) => x.r);
  const loading = items.some((it) => !it.d);
  const { t } = useT();
  if (!rows.length)
    return loading ? <RowSkeleton n={2} /> : <p style={sx("margin:20px 0 0;color:#3A4663")}>{t("Chưa có kết quả nào được công bố cho các giải bạn đăng ký.")}</p>;
  return (
    <div className="fade-up" style={sx("margin-top:4px")}>
      <Career rows={rows.map(({ it, r }) => ({ it, r: r! }))} />
      {rows.map(({ it, r }) => <ResultCard key={it.o.maDangKy} it={it} r={r!} />)}
      <MyDisputes resultName={(id) => {
        const hit = items.find((it) => it.d?.ketQua.some((k) => k.athleteResult.id === id));
        return hit ? [hit.race?.tenGiai, distName(hit)].filter(Boolean).join(", ") : undefined;
      }} />
      <p style={sx("margin:12px 0 0;font-size:13px;color:#56617A;text-wrap:pretty")}>
        {t("Gun Time tính từ súng lệnh, dùng cho hạng chung cuộc. Chip Time tính từ lúc bạn qua thảm Start, dùng cho hạng nhóm tuổi và là thành tích cá nhân của bạn.")}
      </p>
    </div>
  );
}

/** Tổng kết từ các kết quả đã công bố: số giải về đích, tổng km và thành tích tốt nhất từng cự ly. */
function Career({ rows }: { rows: { it: Item; r: RegistrationDetail["ketQua"][number] }[] }) {
  const { t } = useT();
  const done = rows.flatMap(({ it, r }) => {
    const d = it.race?.cuLy.find((c) => c.maCuLy === it.d?.maCuLy);
    const sec = r.athleteResult.chipTimeSeconds;
    return r.athleteResult.competitionStatus === "FINISHED" && d ? [{ km: Number(d.chieuDaiKm), name: d.tenCuLy, sec, race: it.race!.tenGiai }] : [];
  });
  if (!done.length) return null;
  // Cự ly giống nhau nếu cùng số km, dù mỗi giải đặt tên một kiểu.
  const best = new Map<number, (typeof done)[number]>();
  for (const x of done) if (x.sec && x.sec < (best.get(x.km)?.sec ?? Infinity)) best.set(x.km, x);
  const tile = (label: string, value: string, note: string) => (
    <div key={label} style={sx("padding:12px 16px;background:#fff;border:1px solid #E2E8F0;border-top:4px solid #FF5A1F")}>
      <dt style={sx("font-size:13px;color:#56617A")}>{label}</dt>
      <dd style={sx("margin:0;font-weight:800;font-size:26px;line-height:1.2")}>{value}</dd>
      <dd style={sx("margin:0;font-size:13px;color:#3A4663")}>{note}</dd>
    </div>
  );
  return (
    <dl aria-label={t("Tổng kết thành tích")} style={sx("display:grid;grid-template-columns:repeat(auto-fill,minmax(min(170px,100%),1fr));gap:12px;margin:16px 0 4px")}>
      {tile(t("Giải đã hoàn thành"), String(done.length), t("Có kết quả chính thức"))}
      {tile(t("Tổng quãng đường"), fmtKm(Number(done.reduce((s, x) => s + x.km, 0).toFixed(1))), t("Cộng các giải đã về đích"))}
      {[...best.values()].sort((a, b) => a.km - b.km).map((x) => tile(t("Tốt nhất {d}", { d: x.name }), fmtDuration(x.sec), x.race))}
    </dl>
  );
}

function ResultCard({ it, r }: { it: Item; r: RegistrationDetail["ketQua"][number] }) {
  const a = r.athleteResult;
  const km = Number(it.race?.cuLy.find((c) => c.maCuLy === it.d?.maCuLy)?.chieuDaiKm ?? 0);
  const updated = r.leaderboardVersion.versionNumber > 1;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [disputing, setDisputing] = useState(false);
  const { t } = useT();
  const st = STATUS_LABEL[a.competitionStatus];
  const finishedOk = a.competitionStatus === "FINISHED";
  const cert = a.eCertificate?.validityStatus === "VALID" ? a.eCertificate : null;
  const download = async () => {
    if (!cert) return;
    setBusy(true);
    setErr("");
    try {
      saveBlob(await apiBlob(cert.pdfFileUrl), `chung-nhan-${it.o.soBib ?? it.o.maDangKy.slice(0, 8)}.pdf`);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article style={sx("padding:18px 0;border-bottom:1px solid #E2E8F0")}>
      <div style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px")}>
        <h2 style={sx("margin:0;font-size:17px;font-weight:800;line-height:1.3")}>{[it.race?.tenGiai, distName(it)].filter(Boolean).join(", ")}</h2>
        <span style={sx(`font-size:12px;font-weight:700;padding:3px 8px;border-radius:4px;background:${updated ? "#E2EAFB" : "#D6F5F0"};color:${updated ? "#123F8C" : "#00695E"}`)}>
          {updated ? t("CẬP NHẬT, PHIÊN BẢN {v}", { v: r.leaderboardVersion.versionNumber }) : t("CHÍNH THỨC")}
        </span>
        {!finishedOk && st && <span style={sx(`font-size:12px;font-weight:700;color:${st[1]}`)}>{t(st[0])}</span>}
      </div>
      <dl style={sx("display:flex;flex-wrap:wrap;gap:12px 40px;margin:12px 0 0;font-variant-numeric:tabular-nums")}>
        <div><dt style={sx("font-size:13px;color:#56617A")}>Gun Time</dt><dd style={sx("margin:0;font-weight:700;font-size:20px;line-height:1.3")}>{fmtDuration(a.gunTimeSeconds)}</dd><dd style={sx("margin:0;font-size:13px;color:#3A4663")}>{t("Hạng theo giới tính {r}", { r: a.genderRank ? `#${a.genderRank}` : "–" })}</dd></div>
        <div><dt style={sx("font-size:13px;color:#56617A")}>Chip Time</dt><dd style={sx("margin:0;font-weight:700;font-size:20px;line-height:1.3")}>{fmtDuration(a.chipTimeSeconds)}</dd><dd style={sx("margin:0;font-size:13px;color:#3A4663")}>{t("Hạng nhóm tuổi {r}", { r: a.ageGroupRank ? `#${a.ageGroupRank}` : "–" })}</dd></div>
        <div><dt style={sx("font-size:13px;color:#56617A")}>Pace</dt><dd style={sx("margin:0;font-weight:700;font-size:20px;line-height:1.3")}>{a.chipTimeSeconds && km ? pace(a.chipTimeSeconds, km) : "–"}</dd><dd style={sx("margin:0;font-size:13px;color:#3A4663")}>{t("phút/km")}</dd></div>
      </dl>
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px 12px;margin-top:14px;align-items:center")}>
        {cert && <button type="button" onClick={download} disabled={busy} style={btnNavy}>{busy ? t("Đang tải...") : t("Tải chứng nhận")}</button>}
        <Link href={`/ket-qua?giai=${it.o.maGiai}`} style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1.5px solid #0F1A36;border-radius:6px;font-weight:700;text-decoration:none")}>{t("Xem bảng xếp hạng")}</Link>
        {finishedOk && it.o.soBib && <Link href={`/tra-cuu?giai=${it.o.maGiai}&bib=${it.o.soBib}`} style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1.5px solid #0F1A36;font-weight:700;text-decoration:none")}>{t("Tạo thẻ thành tích")}</Link>}
        {!disputing && <button type="button" onClick={() => setDisputing(true)} style={sx("min-height:44px;padding:0 6px;background:none;border:none;font:inherit;font-weight:600;color:#0F1A36;text-decoration:underline;cursor:pointer")}>{t("Kết quả chưa đúng? Gửi khiếu nại")}</button>}
        <span style={sx("color:#56617A;font-size:14px")}>{cert ? "" : t("Chứng nhận sẽ có sau khi ban tổ chức tạo.")}</span>
      </div>
      {err && <p role="alert" style={fieldErr}>{err}</p>}
      {disputing && <DisputeForm maKQ={a.id} onClose={() => setDisputing(false)} />}
    </article>
  );
}

/* ---------------- Hồ sơ và tài khoản ---------------- */

const section = sx("display:flex;flex-wrap:wrap;gap:12px 48px;padding:24px 0;border-bottom:1px solid #E2E8F0");
const sideHead = sx("flex:1 1 220px;max-width:300px");
const sideBody = sx("flex:999 1 420px;min-width:0;max-width:640px");

function ProfileTab() {
  const p = useProfile();
  if (p.isError) return <ErrorState error={p.error} onRetry={() => p.refetch()} />;
  if (!p.data) return <RowSkeleton n={3} />;
  return <ProfileForms key={p.data.id} p={p.data} />;
}

function ProfileForms({ p }: { p: Profile }) {
  const qc = useQueryClient();
  const { t } = useT();
  const router = useRouter();
  const [f, setF] = useState({
    hoTen: p.hoTen ?? "", ngaySinh: p.ngaySinh ?? "", gioiTinh: p.gioiTinh ?? "", sdt: p.sdt ?? "",
    quocTich: p.quocTich ?? "", cauLacBo: p.cauLacBo ?? "", tenLHKC: p.tenLHKC ?? "", sdtLHKC: p.sdtLHKC ?? "", quanHeLHKC: p.quanHeLHKC ?? "",
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState("");
  async function connectGoogle(credential: string) {
    if (linking) return;
    setLinking(true);
    setLinkError("");
    try {
      await linkGoogle(credential);
      await qc.invalidateQueries({ queryKey: ["profile"] });
    } catch (error) {
      setLinkError(errorText(error));
    } finally {
      setLinking(false);
    }
  }
  const [pwSent, setPwSent] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const runner = p.roles.includes("RUNNER");
  const set = (k: keyof typeof f) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setErrs((e) => ({ ...e, [k]: "" }));
    setSaved(false);
  };

  const save = async () => {
    const e: Record<string, string> = {};
    const phone = (v: string) => !v || /^\+?[0-9]{9,15}$/.test(v.replace(/\s/g, ""));
    if (!f.hoTen.trim()) e.hoTen = t("Hãy nhập họ tên.");
    if (!phone(f.sdt)) e.sdt = t("Số điện thoại gồm 9 đến 15 chữ số.");
    if (!phone(f.sdtLHKC)) e.sdtLHKC = t("Số điện thoại gồm 9 đến 15 chữ số.");
    setErrs(e);
    if (Object.keys(e).length) return;
    const norm = (v: string) => (v.trim() ? v.trim() : null);
    setBusy(true);
    setErr("");
    try {
      const next = await updateProfile({
        hoTen: f.hoTen.trim(),
        ngaySinh: norm(f.ngaySinh),
        gioiTinh: (norm(f.gioiTinh) as Profile["gioiTinh"]) ?? null,
        sdt: norm(f.sdt.replace(/\s/g, "")),
        tenLHKC: norm(f.tenLHKC),
        sdtLHKC: norm(f.sdtLHKC.replace(/\s/g, "")),
        quanHeLHKC: norm(f.quanHeLHKC),
        ...(runner ? { quocTich: norm(f.quocTich), cauLacBo: norm(f.cauLacBo) } : {}),
      });
      qc.setQueryData(["profile"], next);
      setSaved(true);
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };

  const resetPw = async () => {
    setPwBusy(true);
    try {
      await forgotPassword(p.email);
      setPwSent(true);
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setPwBusy(false);
    }
  };

  const out = async (all: boolean) => {
    await logout(all);
    qc.clear();
    router.push(all ? "/dang-nhap" : "/");
  };

  const field = (k: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = false, req = false) => (
    <div style={wide ? { gridColumn: "1/-1" } : undefined}>
      <label data-req={req || undefined} htmlFor={`p-${k}`} style={labelStyle}>{t(label)}</label>
      <input aria-required={req || undefined} id={`p-${k}`} value={f[k]} onChange={(e) => set(k)(e.target.value)} style={inputStyle(!!errs[k])} {...extra} />
      {errs[k] && <p role="alert" style={fieldErr}>{errs[k]}</p>}
    </div>
  );

  return (
    <div className="fade-up">
      <section aria-labelledby="h-info" style={section}>
        <div style={sideHead}>
          <h2 id="h-info" style={sx("margin:0;font-size:16px;font-weight:700")}>{t("Thông tin cá nhân")}</h2>
          <p style={sx("margin:4px 0 0;color:#56617A;font-size:14px")}>{t("Dùng để điền sẵn khi đăng ký giải và xếp nhóm tuổi. Ngày sinh và số điện thoại không hiển thị công khai.")}</p>
        </div>
        <div style={sideBody}>
          <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:14px 16px")}>
            {field("hoTen", "Họ tên", { autoComplete: "name" }, true, true)}
            {field("ngaySinh", "Ngày sinh", { type: "date", max: new Date().toISOString().slice(0, 10) })}
            <div>
              <label htmlFor="p-gt" style={labelStyle}>{t("Giới tính")}</label>
              <select id="p-gt" value={f.gioiTinh} onChange={(e) => set("gioiTinh")(e.target.value)} style={inputStyle()}>
                <option value="">{t("Chưa chọn")}</option>
                <option value="FEMALE">{t("Nữ")}</option>
                <option value="MALE">{t("Nam")}</option>
                <option value="OTHER">{t("Khác")}</option>
              </select>
            </div>
            {field("sdt", "Số điện thoại", { type: "tel", autoComplete: "tel" }, false, true)}
            {runner && field("cauLacBo", "Câu lạc bộ")}
            {runner && field("quocTich", "Quốc tịch")}
          </div>
          <h3 style={sx("margin:22px 0 10px;font-size:14px;font-weight:700")}>{t("Liên hệ khẩn cấp")}</h3>
          <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:14px 16px")}>
            {field("tenLHKC", "Họ tên người liên hệ")}
            {field("sdtLHKC", "Số điện thoại", { type: "tel" })}
            {field("quanHeLHKC", "Quan hệ với bạn", { placeholder: t("Ví dụ: anh trai") })}
          </div>
          <button type="button" onClick={save} disabled={busy} style={{ ...btnOrange, marginTop: 18 }}>{busy ? t("Đang lưu...") : t("Lưu thông tin")}</button>
          {saved && <p role="status" style={sx("margin:10px 0 0;color:#00695E;font-weight:600")}>{t("Đã lưu thông tin cá nhân.")}</p>}
          {err && <p role="alert" style={fieldErr}>{err}</p>}
        </div>
      </section>

      <section aria-labelledby="h-email" style={section}>
        <div style={sideHead}>
          <h2 id="h-email" style={sx("margin:0;font-size:16px;font-weight:700")}>{t("Email đăng nhập")}</h2>
          <p style={sx("margin:4px 0 0;color:#56617A;font-size:14px")}>{t("Thông báo và biên lai được gửi về email này.")}</p>
        </div>
        <div style={sideBody}>
          <div style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px")}>
            <span style={sx("font-weight:600;overflow-wrap:anywhere")}>{p.email}</span>
            {p.emailVerifiedAt && <span style={sx("font-size:12px;font-weight:700;padding:3px 8px;background:#D6F5F0;color:#00695E;border-radius:4px")}>{t("Đã xác minh")}</span>}
          </div>
          {p.googleLinked
            ? <p role="status" style={sx("color:#00695E;font-weight:700")}>{t("Đã liên kết Google")}</p>
            : <GoogleButton link busy={linking} onCredential={connectGoogle} />}
          {linkError && <Notice>{linkError}</Notice>}
        </div>
      </section>

      <section aria-labelledby="h-pw" style={section}>
        <div style={sideHead}>
          <h2 id="h-pw" style={sx("margin:0;font-size:16px;font-weight:700")}>{t("Mật khẩu")}</h2>
          <p style={sx("margin:4px 0 0;color:#56617A;font-size:14px")}>{t("Đổi xong, các thiết bị khác cần đăng nhập lại. Máy này vẫn giữ đăng nhập.")}</p>
        </div>
        <div style={sideBody}>
          {p.hasPassword !== false && <ChangePassword />}
          <div style={sx("margin-top:14px;font-size:14px;color:#56617A")}>
            {p.hasPassword === false ? t("Bạn có thể đặt mật khẩu cho tài khoản này qua email.") : t("Quên mật khẩu hiện tại?")}{" "}
            {pwSent ? (
              <span role="status" style={sx("color:#00695E;font-weight:600")}>{t("Đã gửi đường dẫn đặt mật khẩu mới đến {email}.", { email: p.email })}</span>
            ) : (
              <button type="button" onClick={resetPw} disabled={pwBusy} style={sx("min-height:36px;padding:0;background:none;border:none;color:#0F1A36;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer")}>{pwBusy ? t("Đang gửi...") : t("Gửi đường dẫn về email")}</button>
            )}
          </div>
        </div>
      </section>

      <section aria-labelledby="h-ss" style={{ ...section, borderBottom: "none" }}>
        <div style={sideHead}>
          <h2 id="h-ss" style={sx("margin:0;font-size:16px;font-weight:700")}>{t("Phiên đăng nhập")}</h2>
          <p style={sx("margin:4px 0 0;color:#56617A;font-size:14px")}>{t("Nghi ngờ ai đó dùng tài khoản của bạn? Đăng xuất khỏi mọi thiết bị, kể cả máy này.")}</p>
        </div>
        <div style={{ ...sideBody, display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 8 }}>
          <button type="button" onClick={() => out(true)} style={btnOutline}>{t("Đăng xuất khỏi mọi thiết bị")}</button>
          <button type="button" onClick={() => out(false)} style={sx("min-height:44px;padding:0 18px;background:none;border:none;color:#A8340A;font:inherit;font-weight:700;cursor:pointer")}>{t("Đăng xuất")}</button>
        </div>
      </section>
    </div>
  );
}

/** API-97: đổi mật khẩu khi đã đăng nhập. */
function ChangePassword() {
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const { t } = useT();
  const rules = passwordRules(pw);
  const ready = cur && rules.every((r) => r.ok) && pw === pw2;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return setErr(pw !== pw2 ? t("Mật khẩu xác nhận không khớp.") : t("Kiểm tra lại mật khẩu mới."));
    setBusy(true);
    setErr("");
    setOk("");
    try {
      const r = await changePassword(cur, pw, pw2);
      setOk(r.message);
      setCur(""); setPw(""); setPw2("");
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} style={sx("display:grid;gap:12px;max-width:420px")}>
      <div><label data-req htmlFor="pw-cur" style={labelStyle}>{t("Mật khẩu hiện tại")}</label><input id="pw-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} style={inputStyle()} /></div>
      <div>
        <label data-req htmlFor="pw-new" style={labelStyle}>{t("Mật khẩu mới")}</label>
        <input id="pw-new" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} style={inputStyle()} />
        {pw && <ul style={sx("list-style:none;margin:6px 0 0;padding:0;font-size:13px")}>{rules.map((r) => <li key={r.label} style={sx(`color:${r.ok ? "#00695E" : "#56617A"}`)}>{r.ok ? "✓" : "○"} {r.label}</li>)}</ul>}
      </div>
      <div><label data-req htmlFor="pw-2" style={labelStyle}>{t("Nhập lại mật khẩu mới")}</label><input id="pw-2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} style={inputStyle(!!pw2 && pw2 !== pw)} /></div>
      <div><button type="submit" disabled={busy} style={btnOutline}>{busy ? t("Đang đổi...") : t("Đổi mật khẩu")}</button></div>
      {err && <p role="alert" style={fieldErr}>{err}</p>}
      {ok && <p role="status" style={sx("margin:0;color:#00695E;font-weight:600")}>{ok}</p>}
    </form>
  );
}
