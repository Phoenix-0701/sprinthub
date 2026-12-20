"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import AdminShell, { H1, btnL, btnO } from "@/components/AdminShell";
import { DistanceSection, DossierSection, InfoSection, RouteSection, SectionTitle, WaveSection, useReadiness } from "@/components/RaceEditor";
import { ErrorState, RowSkeleton } from "@/components/ui";
import { useOrgRace } from "@/lib/organizer";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

const STEPS = ["Thông tin chung", "Cự ly", "Tuyến đường", "Lịch xuất phát", "Gửi hồ sơ"];

export default function Page() {
  return (
    <Suspense>
      <Wizard />
    </Suspense>
  );
}

function Wizard() {
  const { t } = useT();
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("giai") ?? undefined;
  const step = id ? Math.min(Math.max(Number(params.get("buoc")) || 2, 1), 5) : 1;
  const race = useOrgRace(id);
  const ready = useReadiness(race.data);
  const go = (n: number, gid = id) => router.push(`/quan-ly/tao-giai?giai=${gid}&buoc=${n}`, { scroll: true });

  return (
    <AdminShell maGiai={id} active="new">
      <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px 24px")}>
        <div>
          <h1 style={H1}>{t("Tạo giải chạy mới")}</h1>
          <p style={sx("margin:4px 0 0;color:#56617A")}>{race.data ? `${race.data.tenGiai} · ${t(["DRAFT", "PENDING"].includes(race.data.status) ? "Bản nháp, chưa công khai" : "Đã duyệt, đang công khai")}` : t("Bản nháp chỉ bạn thấy cho tới khi hồ sơ được duyệt.")}</p>
        </div>
        {id && <Link href={`/quan-ly/giai/${id}`} style={btnL}>{t("Lưu nháp và thoát")}</Link>}
      </div>

      <ol aria-label={t("Các bước")} style={sx("list-style:none;display:flex;flex-wrap:wrap;gap:4px;margin:28px 0 0;padding:0")}>
        {STEPS.map((label, i) => {
          const n = i + 1, cur = n === step, done = n < step;
          const can = !!id || n === 1;
          return (
            <li key={label} style={sx("flex:1 1 150px")}>
              <button type="button" disabled={!can} aria-current={cur ? "step" : undefined} onClick={() => can && id && go(n)}
                style={sx(`width:100%;display:flex;align-items:center;gap:10px;min-height:52px;padding:0 12px;background:${cur ? "#0F1A36" : "#fff"};color:${cur ? "#fff" : can ? "#0F1A36" : "#8391A8"};border:1.5px solid ${cur || done ? "#0F1A36" : "#CBD5E1"};border-radius:0;font:inherit;font-weight:${cur ? 800 : 600};text-align:left;cursor:${can ? "pointer" : "default"}`)}>
                <span aria-hidden="true" style={sx(`flex:none;width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;background:${cur ? "#FF5A1F" : done ? "#0F1A36" : "#fff"};color:${cur ? "#0F1A36" : done ? "#fff" : "#3A4663"};box-shadow:inset 0 0 0 1.5px ${cur ? "#FF5A1F" : "#0F1A36"};font-weight:800;font-size:14px`)}>{done ? "✓" : n}</span>
                {t(label)}
              </button>
            </li>
          );
        })}
      </ol>

      <div style={sx("display:flex;flex-wrap:wrap;gap:32px 40px;margin-top:28px;align-items:flex-start")}>
        <div style={sx("flex:999 1 520px;min-width:0")}>
          {id && race.isPending && <RowSkeleton n={3} />}
          {id && race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
          {step === 1 && (!id || race.data) && (
            <>
              <SectionTitle sub={t("Bước 1 tạo bản nháp. Bạn sửa lại được bất cứ lúc nào trước khi nộp hồ sơ.")}>{t("Thông tin chung")}</SectionTitle>
              <InfoSection race={race.data} onCreated={(newId) => go(2, newId)} />
            </>
          )}
          {race.data && step === 2 && (<><SectionTitle sub={t("Cự ly mới có sẵn bộ nhóm tuổi mặc định, mở mục Nhóm tuổi để chỉnh.")}>{t("Cự ly")}</SectionTitle><DistanceSection race={race.data} /></>)}
          {race.data && step === 3 && (<><SectionTitle sub={t("Tải tệp GPX và đặt trạm bấm giờ, COT cho từng cự ly.")}>{t("Tuyến đường")}</SectionTitle><RouteSection race={race.data} /></>)}
          {race.data && step === 4 && (<><SectionTitle sub={t("Mỗi cự ly cần ít nhất một wave.")}>{t("Lịch xuất phát")}</SectionTitle><WaveSection race={race.data} /></>)}
          {race.data && step === 5 && (<><SectionTitle sub={t("Tải hồ sơ Word, đóng dấu rồi nộp lại. Giải được duyệt ngay sau khi nộp.")}>{t("Gửi hồ sơ")}</SectionTitle><DossierSection race={race.data} /></>)}
          {id && (
            <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin-top:28px;padding-top:16px;border-top:1px solid #CBD5E1")}>
              {step > 1 ? <button type="button" onClick={() => go(step - 1)} style={btnL}>← {t("Quay lại")}</button> : <span />}
              {step < 5 ? (
                <button type="button" onClick={() => go(step + 1)} style={btnO}>{t("Tiếp tục")} →</button>
              ) : (
                <Link href={`/quan-ly/giai/${id}`} style={btnO}>{t("Về tổng quan giải")}</Link>
              )}
            </div>
          )}
        </div>
        <aside aria-label={t("Tiến độ thiết lập")} style={sx("flex:1 1 240px;background:#fff;border:1px solid #CBD5E1;padding:16px 18px")}>
          <h2 style={sx("margin:0 0 10px;font-size:17px;font-weight:800")}>{t("Sẵn sàng nộp hồ sơ")}</h2>
          <ul style={sx("list-style:none;margin:0;padding:0;display:grid;gap:8px")}>
            {ready.map((x) => (
              <li key={x.label} style={sx("display:flex;gap:10px;align-items:center")}>
                <span aria-hidden="true" style={sx(`flex:none;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;background:${x.ok ? "#00695E" : "#fff"};color:#fff;box-shadow:inset 0 0 0 1.5px ${x.ok ? "#00695E" : "#8391A8"}`)}>{x.ok ? "✓" : ""}</span>
                <span style={sx(`color:${x.ok ? "#0F1A36" : "#56617A"}`)}>{t(x.label)}<span className="sr-only">: {t(x.ok ? "xong" : "chưa xong")}</span></span>
              </li>
            ))}
          </ul>
          {race.data && race.data.canhBaoCauHinh.length > 0 && (
            <p style={sx("margin:12px 0 0;font-size:14px;color:#7A4E00")}>{t("{n} cảnh báo cấu hình, xem ở bước Gửi hồ sơ.", { n: race.data.canhBaoCauHinh.length })}</p>
          )}
        </aside>
      </div>
    </AdminShell>
  );
}
