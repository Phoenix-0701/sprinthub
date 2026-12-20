"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams } from "next/navigation";
import { useQueries, useQuery } from "@tanstack/react-query";
import AdminShell, { H1, H2, btnO, tag } from "@/components/AdminShell";
import { ErrorState, RowSkeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDate, fmtNumber } from "@/lib/format";
import { STATUS_LOOK, useMyRaces, useOrgRace, type OrgRaceDetail, type Page } from "@/lib/organizer";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";
import { spread, warp } from "@/lib/timeline";
import PtcmHome from "@/components/PtcmHome";
import { useAccess } from "@/lib/ops";

type Stats = { totals: { registered: number; approved: number; pending: number; paid: number; kitCollected: number; started: number; finished: number; needsVerification: number } };

export default function Overview() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const acc = useAccess(maGiai);
  return (
    <AdminShell maGiai={maGiai} active="home">
      {acc?.role === "ptcm" ? <PtcmHome maGiai={maGiai} /> : acc?.role === "org" ? <OrgOverview maGiai={maGiai} /> : null}
    </AdminShell>
  );
}

function OrgOverview({ maGiai }: { maGiai: string }) {
  const race = useOrgRace(maGiai);
  return (
    <>
      {race.isPending && <RowSkeleton n={3} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {race.data && <Body r={race.data} />}
    </>
  );
}

function Body({ r }: { r: OrgRaceDetail }) {
  const { t } = useT();
  const base = `/quan-ly/giai/${r.maGiai}`;
  const look = STATUS_LOOK[r.status];
  const live = !["DRAFT", "PENDING", "CANCELLED"].includes(r.status);
  const pending = useQuery({
    queryKey: ["org-regs-count", r.maGiai, "PENDING"],
    enabled: live,
    queryFn: ({ signal }) => api<Page<unknown>>(`/organizer/races/${r.maGiai}/registrations`, { query: { ttDuyet: "PENDING", limit: 1 }, signal }),
  });
  const money = useQuery({
    queryKey: ["org-recon-count", r.maGiai],
    enabled: live,
    queryFn: ({ signal }) => api<Page<unknown>>(`/organizer/races/${r.maGiai}/payments/pending-reconciliation`, { query: { limit: 1 }, signal }),
  });
  const stats = useQuery({
    queryKey: ["org-stats", r.maGiai],
    enabled: live,
    retry: false,
    queryFn: ({ signal }) => api<Stats>(`/operator/races/${r.maGiai}/statistics`, { signal }),
  });
  const staff = useQuery({
    queryKey: ["org-personnel", r.maGiai],
    queryFn: ({ signal }) => api<{ items: unknown[] }>(`/organizer/races/${r.maGiai}/personnel`, { signal }),
  });

  // Việc cần làm, suy ra từ dữ liệu thật của giải
  const tasks: { n: string; title: string; body: string; cta: string; href: string; hot?: boolean }[] = [];
  if (r.status === "DRAFT" || r.status === "PENDING") {
    const missing = r.cuLy.length === 0;
    if (missing) tasks.push({ n: "0", title: t("Chưa có cự ly nào"), body: t("Thêm cự ly, nhóm tuổi, trạm và wave trước khi nộp hồ sơ."), cta: t("Thiết lập"), href: `${base}/thong-tin?muc=culy`, hot: true });
    tasks.push({ n: "!", title: t("Nộp hồ sơ xin phép"), body: t("Tải file Word, đóng dấu rồi nộp lại bản có dấu. Giải chỉ hiện công khai sau khi hồ sơ được duyệt."), cta: t("Mở hồ sơ"), href: `${base}/thong-tin?muc=hoso`, hot: true });
  }
  if (r.canhBaoCauHinh.length)
    tasks.push({ n: String(r.canhBaoCauHinh.length), title: t("Cấu hình cần xem lại"), body: r.canhBaoCauHinh.slice(0, 2).map((c) => c.message).join(" "), cta: t("Sửa"), href: `${base}/thong-tin?muc=culy`, hot: true });
  if (pending.data?.total) tasks.push({ n: String(pending.data.total), title: t("Đơn chờ duyệt"), body: t("Đơn đã đủ điều kiện cần duyệt để cấp BIB và QR nhận race-kit."), cta: t("Duyệt"), href: `${base}/dang-ky` });
  if (money.data?.total) tasks.push({ n: String(money.data.total), title: t("Giao dịch cần đối soát"), body: t("Biên lai chuyển khoản chờ xác nhận, tiền thừa hoặc trả trễ cần hoàn."), cta: t("Đối soát"), href: `${base}/dang-ky?tab=doisoat` });
  if (staff.data && staff.data.items.length === 0 && r.status !== "CANCELLED" && r.status !== "FINISHED")
    tasks.push({ n: "0", title: t("Chưa mời nhân sự"), body: t("Mời Phụ trách chuyên môn và phân nhân viên vào quầy race-kit, các trạm."), cta: t("Mời"), href: `${base}/nhan-su` });

  const tot = stats.data?.totals;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
  const statRows = tot
    ? [
        { label: t("Đã duyệt"), value: tot.approved, note: t("Trên {n} đơn", { n: fmtNumber(tot.registered) }), fill: pct(tot.approved, tot.registered) },
        { label: t("Đã nhận race-kit"), value: tot.kitCollected, note: t("{p}% số đã duyệt", { p: pct(tot.kitCollected, tot.approved) }), fill: pct(tot.kitCollected, tot.approved) },
        { label: t("Đã xuất phát"), value: tot.started, note: t("{p}% số đã nhận kit", { p: pct(tot.started, tot.kitCollected) }), fill: pct(tot.started, tot.kitCollected) },
        { label: t("Đã về đích"), value: tot.finished, note: t("Tạm thời, {p}% số đã xuất phát", { p: pct(tot.finished, tot.started) }), fill: pct(tot.finished, tot.started) },
      ]
    : [];

  return (
    <>
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px 24px")}>
        <div style={sx("min-width:0")}>
          <h1 style={H1}>{r.tenGiai}</h1>
          <p style={sx("margin:6px 0 0;display:flex;flex-wrap:wrap;align-items:center;gap:8px;color:#3A4663;font-size:14px")}>
            <span style={tag(look.bg, look.fg)}>{t(look.label)}</span>
            {r.thoiGianToChuc ? t("Ngày chạy {ngay}", { ngay: fmtDate(r.thoiGianToChuc) }) : t("Chưa đặt ngày chạy")}
            {r.diaDiem ? `, ${r.diaDiem}` : ""}
          </p>
        </div>
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
          {live && <Link href={`/giai/${r.maGiai}`} style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1.5px solid #0F1A36;font-weight:700;text-decoration:none;color:#0F1A36")}>{t("Xem trang giải")}</Link>}
          <Link href={`${base}/thong-tin`} style={btnO}>{t(r.status === "DRAFT" ? "Tiếp tục thiết lập" : "Sửa thông tin giải")}</Link>
        </div>
      </div>

      <Timeline r={r} />

      <div style={sx("display:flex;flex-wrap:wrap;gap:40px 56px;margin-top:24px;align-items:flex-start")}>
        <section aria-labelledby="canxuly" style={sx("flex:3 1 440px;min-width:0")}>
          <h2 id="canxuly" style={H2}>{t("Cần xử lý ngay")}</h2>
          <ul style={sx("list-style:none;margin:0;padding:0;border-top:1px solid #E2E8F0")}>
            {tasks.map((k) => (
              <li key={k.title}>
                <Link className="task" href={k.href} style={sx("display:flex;align-items:flex-start;gap:20px;padding:16px 0;border-bottom:1px solid #E2E8F0;text-decoration:none;color:#0F1A36")}>
                  <span style={sx(`flex:0 0 52px;font-weight:900;font-size:31px;line-height:1.1;color:${k.hot ? "#C2410C" : "#0F1A36"}`)}>{k.n}</span>
                  <span style={sx("flex:1 1 auto;min-width:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 20px")}>
                    <span style={sx("flex:1 1 240px;min-width:0")}>
                      <span style={sx("display:block;font-weight:800;font-size:1.12em")}>{k.title}</span>
                      <span style={sx("display:block;color:#3A4663;font-size:14px")}>{k.body}</span>
                    </span>
                    <span className="task-cta" style={sx("flex:none;font-weight:800;text-decoration:underline;text-underline-offset:3px;font-size:1.12em")}>{k.cta}</span>
                  </span>
                </Link>
              </li>
            ))}
            {tasks.length === 0 && <li style={sx("padding:16px 0;border-bottom:1px solid #E2E8F0;color:#3A4663")}>{t("Không có việc gấp. Mọi thứ đang ổn.")}</li>}
          </ul>
        </section>

        <section aria-labelledby="tinhhinh" style={sx("flex:2 1 300px;min-width:0")}>
          <h2 id="tinhhinh" style={H2}>{t("Tình hình giải")}</h2>
          {!live && <p style={sx("margin:0;padding:14px 0;border-top:1px solid #E2E8F0;color:#3A4663")}>{t("Số liệu đăng ký hiện ra sau khi giải được duyệt và mở đăng ký.")}</p>}
          {live && !tot && !stats.isError && <RowSkeleton n={2} />}
          {stats.isError && <p style={sx("margin:0;padding:14px 0;border-top:1px solid #E2E8F0;color:#3A4663")}>{t("Chưa lấy được số liệu thống kê.")}</p>}
          {tot && (
            <dl style={sx("margin:0;border-top:1px solid #E2E8F0")}>
              {statRows.map((s) => (
                <div key={s.label} style={sx("padding:14px 0;border-bottom:1px solid #E2E8F0")}>
                  <div style={sx("display:flex;align-items:baseline;justify-content:space-between;gap:12px")}>
                    <dt style={sx("font-weight:600")}>{s.label}</dt>
                    <dd style={sx("margin:0;font-weight:900;font-size:26px;line-height:1.1")}>{fmtNumber(s.value)}</dd>
                  </div>
                  <div aria-hidden="true" style={sx("height:6px;margin-top:8px;background:#E2E8F0;overflow:hidden")}>
                    <span className="road-done" style={sx(`display:block;width:${s.fill}%;height:100%;background:#0F1A36`)} />
                  </div>
                  <dd style={sx("margin:4px 0 0;font-size:13px;color:#3A4663")}>{s.note}</dd>
                </div>
              ))}
            </dl>
          )}
          {live && r.cuLy.some((d) => d.soDaDuyet !== undefined) && (
            <div style={sx("margin-top:18px")}>
              <h3 style={sx("margin:0 0 6px;font-family:var(--font-display),sans-serif;font-weight:800;font-size:17px;text-transform:uppercase")}>{t("Suất theo cự ly")}</h3>
              {r.cuLy.filter((d) => !d.huyLuc).map((d) => {
                const n = d.soDaDuyet ?? 0, cap = d.sucChua ?? 0;
                return (
                  <div key={d.maCuLy} style={sx("padding:8px 0;border-top:1px solid #E2E8F0")}>
                    <div style={sx("display:flex;justify-content:space-between;gap:8px;font-size:14px")}>
                      <span style={sx("font-weight:700")}>{d.tenCuLy}</span>
                      <span style={sx("font-variant-numeric:tabular-nums")}>{fmtNumber(n)}{cap ? ` / ${fmtNumber(cap)}` : ""} {t("đã duyệt")}{d.soChoDuyet ? ` · ${t("{n} chờ", { n: fmtNumber(d.soChoDuyet) })}` : ""}</span>
                    </div>
                    {cap > 0 && <div aria-hidden="true" style={sx("height:6px;margin-top:6px;background:#E2E8F0")}><span style={sx(`display:block;width:${Math.min(100, Math.round((100 * n) / cap))}%;height:100%;background:#FF5A1F`)} /></div>}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <MyRaces current={r.maGiai} />
    </>
  );
}

/** Đường đua vòng đời: các cột mốc ngày của giải trên một trục thời gian, hôm nay tô đậm. */
function Timeline({ r }: { r: OrgRaceDetail }) {
  const { t } = useT();
  const base = `/quan-ly/giai/${r.maGiai}`;
  const pts = [
    [t("Mở đăng ký"), r.hanMoDangKy, `${base}/dang-ky`],
    [t("Đóng đăng ký"), r.hanDongDangKy, `${base}/dang-ky`],
    [t("Ngày chạy"), r.thoiGianToChuc, `${base}/dieu-hanh`],
  ].filter((p): p is [string, string, string] => !!p[1]);
  const [now] = useState(() => Date.now());
  if (pts.length < 2) return null;
  const times = pts.map((p) => new Date(p[1]).getTime());
  // Trục chỉ theo các mốc; hôm nay xa các mốc (giải cũ) thì ghim ở mép để mốc không dồn vào nhau.
  const lo = Math.min(...times) - 3 * 864e5;
  const hi = Math.max(...times) + 3 * 864e5;
  const x = (ms: number) => 4 + ((ms - lo) / (hi - lo)) * 92;
  // Theo tỉ lệ thời gian rồi giãn: hai mốc cách nhau ít nhất 12% trục (đủ cho thẻ ngày và nhãn), giữ thứ tự.
  const raw = times.map(x);
  const pos = spread(times, 12, raw[0], raw[raw.length - 1]);
  const today = Math.min(99, Math.max(1, warp(x(now), raw, pos)));
  return (
    <section aria-labelledby="vongdoi" style={sx("margin-top:32px")}>
      <h2 id="vongdoi" className="sr-only">{t("Vòng đời giải")}</h2>
      <div className="course-scroll">
        <ol className="course" style={sx("list-style:none;margin:0 24px;padding:0;position:relative;height:150px")}>
          <span aria-hidden="true" style={sx("position:absolute;left:0;right:0;top:100px;height:4px;background:#E2E8F0")} />
          <span aria-hidden="true" className="road-done" style={sx(`position:absolute;left:0;width:${today}%;top:100px;height:4px;background:#0F1A36`)} />
          <span aria-hidden="true" style={sx(`position:absolute;left:${today}%;top:92px;width:2px;height:20px;background:#FF5A1F`)} />
          <span style={sx(`position:absolute;left:${today}%;top:116px;transform:translateX(-50%);font-size:12px;font-weight:800;color:#C2410C;white-space:nowrap`)}>{t("HÔM NAY")}</span>
          {pts.map(([label, iso, href], i) => {
            const ms = new Date(iso).getTime();
            const done = ms < now;
            return (
              <li key={label} className="post" style={{ ...sx(`position:absolute;left:${pos[i]}%;bottom:48px;width:96px;transform:translateX(-50%);text-align:center`), animationDelay: `${i * 80}ms` }}>
                <Link href={href} aria-label={`${label}, ${fmtDate(iso)}, ${t(done ? "đã qua" : "sắp tới")}`} style={sx("display:block;text-decoration:none;color:#0F1A36")}>
                  <span style={sx(`display:inline-block;min-width:54px;background:#fff;box-shadow:inset 0 0 0 1.5px ${done ? "#0F1A36" : "#8391A8"};overflow:hidden`)}>
                    <span style={sx(`display:block;height:10px;background:${done ? "#0F1A36" : "#FF5A1F"}`)} />
                    <span style={sx("display:block;padding:2px 8px 4px;font-weight:900;font-size:22px;line-height:1.15")}>{fmtDate(iso).slice(0, 5)}</span>
                  </span>
                  <span aria-hidden="true" style={sx(`display:block;width:3px;height:12px;margin:0 auto;background:${done ? "#0F1A36" : "#CBD5E1"}`)} />
                  <span style={sx("position:absolute;left:50%;bottom:calc(100% + 4px);width:96px;transform:translateX(-50%);font-size:12px;line-height:1.25;font-weight:700;color:#3A4663")}>{label}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function MyRaces({ current }: { current: string }) {
  const { t } = useT();
  const races = useMyRaces();
  const list = races.data?.items ?? [];
  const counts = useQueries({
    queries: list.map((r) => ({
      queryKey: ["org-regs-count", r.maGiai, "ALL"],
      enabled: !["DRAFT", "PENDING"].includes(r.status),
      queryFn: ({ signal }: { signal: AbortSignal }) => api<Page<unknown>>(`/organizer/races/${r.maGiai}/registrations`, { query: { limit: 1 }, signal }),
    })),
  });
  if (!list.length) return null;
  return (
    <section aria-labelledby="giaicuatoi" style={sx("margin-top:48px")}>
      <div style={sx("display:flex;justify-content:space-between;align-items:baseline;gap:12px")}>
        <h2 id="giaicuatoi" style={H2}>{t("Giải của tôi")}</h2>
        <Link href="/quan-ly/tao-giai" style={sx("font-weight:700;color:#0F1A36;text-underline-offset:3px")}>{t("Tạo giải mới")}</Link>
      </div>
      <div style={sx("overflow-x:auto")}>
        <div role="table" aria-label={t("Danh sách giải")} style={sx("min-width:680px")}>
          <div role="row" style={sx("display:grid;grid-template-columns:2fr 1fr 1.2fr 1.2fr 1.3fr;gap:16px;padding:10px 0;border-bottom:1px solid #CBD5E1;font-size:13px;font-weight:700;color:#3A4663")}>
            <span role="columnheader">{t("Tên giải")}</span><span role="columnheader">{t("Ngày chạy")}</span><span role="columnheader">{t("Trạng thái")}</span><span role="columnheader">{t("Đơn đăng ký")}</span><span role="columnheader">{t("Việc tiếp theo")}</span>
          </div>
          {list.map((r, i) => {
            const look = STATUS_LOOK[r.status];
            const n = counts[i]?.data?.total;
            const cap = r.quyMoDuKien ?? 0;
            const base = `/quan-ly/giai/${r.maGiai}`;
            const next: [string, string] =
              r.status === "DRAFT" || r.status === "PENDING" ? ["Tiếp tục thiết lập", `${base}/thong-tin`]
              : r.status === "OPEN_REGISTRATION" || r.status === "APPROVED" ? ["Duyệt đơn", `${base}/dang-ky`]
              : r.status === "CLOSED_REGISTRATION" ? ["Phát race-kit", `${base}/dang-ky`]
              : r.status === "RUNNING" ? ["Điều hành giải", `${base}/dieu-hanh`]
              : r.status === "FINISHED" ? ["Xem kết quả", `${base}/ket-qua`] : ["Xem lại", base];
            return (
              <div key={r.maGiai} className="mine-row" role="row" style={sx(`display:grid;grid-template-columns:2fr 1fr 1.2fr 1.2fr 1.3fr;gap:16px;align-items:center;min-height:64px;padding:10px 0;border-bottom:1px solid #E2E8F0;${r.maGiai === current ? "box-shadow:inset 4px 0 0 #FF5A1F;padding-left:12px" : ""}`)}>
                <span role="rowheader" style={sx("font-weight:700")}><Link href={base} style={sx("color:#0F1A36;text-decoration:none")}>{r.tenGiai}</Link></span>
                <span role="cell">{r.thoiGianToChuc ? fmtDate(r.thoiGianToChuc) : t("Chưa đặt")}</span>
                <span role="cell"><span style={tag(look.bg, look.fg)}>{t(look.label)}</span></span>
                <span role="cell">
                  <span style={sx("display:block;font-size:14px")}>{n === undefined ? t("Chưa mở") : `${fmtNumber(n)}${cap ? ` / ${fmtNumber(cap)}` : ""}`}</span>
                  <span aria-hidden="true" style={sx("display:block;height:4px;margin-top:4px;max-width:140px;background:#E2E8F0;overflow:hidden")}>
                    <span style={sx(`display:block;width:${cap && n ? Math.min(100, Math.round((n / cap) * 100)) : 0}%;height:100%;background:#0F1A36`)} />
                  </span>
                </span>
                <span role="cell"><Link className="mine-link" href={next[1]} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:700;color:#0F1A36;text-underline-offset:3px")}>{t(next[0])}</Link></span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
