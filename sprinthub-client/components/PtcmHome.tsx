"use client";

import Link from "next/link";
import { useQueries, useQuery } from "@tanstack/react-query";
import { H1, H2, btnO } from "@/components/AdminShell";
import { ErrorState, RowSkeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { PERM_LABEL, useAccess, useOpsRace, type Perm } from "@/lib/ops";
import type { Page } from "@/lib/organizer";
import { activeDistances, sortDistances } from "@/lib/races";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

/** Trang "Việc của tôi" của Phụ trách chuyên môn (thiết kế QuanLyPTCM). */
export default function PtcmHome({ maGiai }: { maGiai: string }) {
  const { t } = useT();
  const acc = useAccess(maGiai);
  const race = useOpsRace(maGiai, acc?.role);
  const dists = race.data ? sortDistances(activeDistances(race.data.cuLy)) : [];
  const base = `/quan-ly/giai/${maGiai}`;
  const anomalies = useQueries({
    queries: dists.map((d) => ({
      queryKey: ["anomalies", d.maCuLy, "count"],
      retry: false,
      queryFn: ({ signal }: { signal: AbortSignal }) => api<Page<unknown>>(`/operator/distances/${d.maCuLy}/anomalies`, { query: { limit: 1 }, signal }),
    })),
  });
  const disputes = useQuery({
    queryKey: ["disputes", maGiai, "open-count"],
    enabled: !!acc?.can("HANDLE_DISPUTE"),
    queryFn: ({ signal }) => api<Page<unknown>>("/disputes", { query: { maGiai, ttXuLy: "DISPUTE_OPEN", limit: 1 }, signal }),
  });
  if (race.isPending) return <RowSkeleton n={3} />;
  if (race.isError) return <ErrorState error={race.error} onRetry={() => race.refetch()} />;
  const r = race.data;
  const nAnom = anomalies.reduce((a, q) => a + (q.data?.total ?? 0), 0);
  const queue = [
    { n: nAnom, title: t("Kết quả cần kiểm tra"), body: t("VĐV có dữ liệu thiếu hoặc bất thường, kể cả đề xuất DNS, DNF khi cự ly đã đóng."), href: `${base}/ket-qua`, show: acc?.can("VERIFY_ANOMALY") || acc?.can("CONFIRM_DNS_DNF_DSQ") },
    { n: disputes.data?.total ?? 0, title: t("Khiếu nại đang mở"), body: t("VĐV gửi sau khi kết quả công bố. Trả lời trong hạn để không quá hạn."), href: `${base}/khieu-nai`, show: acc?.can("HANDLE_DISPUTE") },
  ].filter((q) => q.show);
  return (
    <>
      <h1 style={H1}>{t("Việc của tôi")}</h1>
      <p style={sx("margin:4px 0 0;color:#3A4663;max-width:68ch")}>{t("Bạn phụ trách phần chuyên môn của {ten}. Khi bạn xác minh xong, Ban tổ chức sẽ chốt và công bố kết quả.", { ten: r.tenGiai })}</p>
      {r.status === "RUNNING" && (
        <Link href={`${base}/dieu-hanh`} style={{ ...btnO, marginTop: 16 }}>{t("Giải đang diễn ra: mở Điều hành")}</Link>
      )}
      <h2 style={{ ...H2, marginTop: 28 }}>{t("Hàng đợi xác minh")}</h2>
      <ul style={sx("list-style:none;margin:0;padding:0;display:grid;gap:8px;max-width:760px")}>
        {queue.map((q) => (
          <li key={q.title}>
            <Link href={q.href} className="task" style={sx("display:flex;gap:16px;align-items:center;padding:14px 16px;background:#fff;border:1px solid #CBD5E1;color:#0F1A36;text-decoration:none")}>
              <span style={sx(`flex:none;min-width:48px;text-align:center;font-size:28px;font-weight:900;color:${q.n ? "#FF5A1F" : "#56617A"}`)}>{q.n}</span>
              <span style={sx("flex:1 1 auto;min-width:0")}>
                <span style={sx("display:block;font-weight:700")}>{q.title}</span>
                <span style={sx("display:block;font-size:14px;color:#56617A")}>{q.body}</span>
              </span>
              <span className="task-cta" style={sx("flex:none;font-weight:700")}>{t("Mở")} →</span>
            </Link>
          </li>
        ))}
      </ul>
      <div style={sx("display:flex;flex-wrap:wrap;gap:16px;margin-top:28px;max-width:760px")}>
        <section style={sx("flex:1 1 300px;background:#fff;border:1px solid #CBD5E1;padding:16px 18px")}>
          <h2 style={{ ...H2, fontSize: 18 }}>{t("Quyền của bạn ở giải này")}</h2>
          <p style={sx("margin:0 0 8px;font-size:14px;color:#56617A")}>{t("Ban tổ chức cấp và có thể thay đổi bất cứ lúc nào.")}</p>
          <ul style={sx("list-style:none;margin:0;padding:0")}>
            {(Object.keys(PERM_LABEL) as Perm[]).map((p) => {
              const on = !!acc?.can(p);
              return (
                <li key={p} style={sx(`display:flex;gap:8px;align-items:center;min-height:32px;color:${on ? "#0F1A36" : "#56617A"}`)}>
                  <span aria-hidden="true" style={sx(`font-weight:800;color:${on ? "#00695E" : "#A8340A"}`)}>{on ? "✓" : "×"}</span>
                  {t(PERM_LABEL[p])}{on ? "" : ` (${t("chưa được cấp")})`}
                </li>
              );
            })}
          </ul>
        </section>
        <section style={sx("flex:1 1 300px;background:#EEF2F7;padding:16px 18px")}>
          <h2 style={{ ...H2, fontSize: 18 }}>{t("Chỉ Ban tổ chức mới làm được")}</h2>
          <p style={sx("margin:0;color:#3A4663")}>{t("Chốt kết quả, công bố, hiệu chỉnh sau khi chốt, quản lý mẫu chứng nhận, xuất báo cáo.")}</p>
        </section>
      </div>
    </>
  );
}
