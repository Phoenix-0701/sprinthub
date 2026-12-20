"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import AdminShell, { H1, btnL, tag } from "@/components/AdminShell";
import { CloneForm, DangerSection, DistanceSection, DossierSection, InfoSection, RouteSection, SectionTitle, WaveSection, lockedNote } from "@/components/RaceEditor";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { STATUS_LOOK, useOrgRace, type OrgRaceDetail } from "@/lib/organizer";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

const SECS = [
  ["chung", "Thông tin chung"],
  ["culy", "Cự ly và nhóm tuổi"],
  ["tuyen", "Tuyến đường"],
  ["wave", "Lịch xuất phát"],
  ["hoso", "Hồ sơ xin phép"],
  ["huy", "Hủy giải"],
] as const;
type Sec = (typeof SECS)[number][0];

export default function Page() {
  return (
    <Suspense>
      <Edit />
    </Suspense>
  );
}

function Edit() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const race = useOrgRace(maGiai);
  return (
    <AdminShell maGiai={maGiai} active="edit">
      {race.isPending && <RowSkeleton n={3} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {race.data && <Body r={race.data} />}
    </AdminShell>
  );
}

function Body({ r }: { r: OrgRaceDetail }) {
  const { t } = useT();
  const params = useSearchParams();
  const router = useRouter();
  const sec = (SECS.find((s) => s[0] === params.get("muc"))?.[0] ?? "chung") as Sec;
  const [copy, setCopy] = useState(false);
  const look = STATUS_LOOK[r.status];
  const note = lockedNote(r) || (r.status === "OPEN_REGISTRATION" ? t("Giải đang mở đăng ký. Đổi ngày chạy hoặc cự ly sẽ ảnh hưởng tới VĐV đã đăng ký, hãy gửi thông báo sau khi lưu.") : "");
  const pick = (s: Sec) => router.replace(`/quan-ly/giai/${r.maGiai}/thong-tin?muc=${s}`, { scroll: false });

  return (
    <>
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px 24px")}>
        <div style={sx("min-width:0")}>
          <h1 style={H1}>{t("Thông tin giải chạy")}</h1>
          <p style={sx("margin:4px 0 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center")}>
            <span style={sx("font-weight:600")}>{r.tenGiai}</span>
            <span style={tag(look.bg, look.fg)}>{t(look.label)}</span>
          </p>
        </div>
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
          {!["DRAFT", "PENDING"].includes(r.status) && <Link href={`/giai/${r.maGiai}`} style={btnL}>{t("Xem trang giải")}</Link>}
          <button type="button" onClick={() => setCopy(!copy)} aria-expanded={copy} style={btnL}>{t("Sao chép giải")}</button>
        </div>
      </div>
      {note && <div style={sx("margin-top:12px")}><Notice tone="warn">{note}</Notice></div>}
      {copy && <CloneForm race={r} onClose={() => setCopy(false)} />}

      <div style={sx("display:flex;flex-wrap:wrap;gap:32px 40px;margin-top:28px;align-items:flex-start")}>
        <nav aria-label={t("Các phần của giải")} style={sx("flex:1 1 200px;display:flex;flex-wrap:wrap;gap:2px;position:sticky;top:16px")}>
          {SECS.map(([k, label]) => {
            const on = k === sec;
            const warn = k === "culy" && r.canhBaoCauHinh.length > 0;
            return (
              <button key={k} type="button" aria-current={on ? "true" : undefined} onClick={() => pick(k)}
                style={sx(`flex:1 1 180px;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;padding:0 12px;background:${on ? "#0F1A36" : "transparent"};color:${on ? "#fff" : k === "huy" ? "#A8340A" : "#0F1A36"};border:none;border-radius:0;font:inherit;font-weight:${on ? 700 : 500};text-align:left;cursor:pointer`)}>
                <span>{t(label)}</span>
                {warn && <span aria-label={t("Cần xem lại")} style={sx("width:8px;height:8px;background:#FF5A1F")} />}
              </button>
            );
          })}
        </nav>
        <div style={sx("flex:999 1 480px;min-width:0")}>
          {sec === "chung" && (<><SectionTitle sub={t("VĐV thấy các thông tin này trên trang giải.")}>{t("Thông tin chung")}</SectionTitle><InfoSection race={r} /></>)}
          {sec === "culy" && (<><SectionTitle sub={t("Mỗi cự ly có sức chứa, lệ phí, dải BIB và nhóm tuổi xếp hạng riêng.")}>{t("Cự ly và nhóm tuổi")}</SectionTitle><DistanceSection race={r} /></>)}
          {sec === "tuyen" && (<><SectionTitle sub={t("Tệp GPX và các trạm bấm giờ của từng cự ly.")}>{t("Tuyến đường")}</SectionTitle><RouteSection race={r} /></>)}
          {sec === "wave" && (<><SectionTitle sub={t("Giờ xuất phát dự kiến của từng đợt (Start Wave).")}>{t("Lịch xuất phát")}</SectionTitle><WaveSection race={r} /></>)}
          {sec === "hoso" && (<><SectionTitle sub={t("Giải chỉ hiện công khai sau khi hồ sơ có dấu mộc được nộp.")}>{t("Hồ sơ xin phép")}</SectionTitle><DossierSection race={r} /></>)}
          {sec === "huy" && (<><SectionTitle>{t("Hủy giải")}</SectionTitle><DangerSection race={r} /></>)}
        </div>
      </div>
    </>
  );
}
