"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import AdminShell, { H1, btnO, lastRace } from "@/components/AdminShell";
import { ErrorState } from "@/components/ui";
import { useMyRaces } from "@/lib/organizer";
import { useSession } from "@/lib/session";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

const GUIDE = [
  ["Tạo giải", "Tên, thời gian, địa điểm, quy mô. Sau bước này giải ở bản nháp, chưa ai thấy."],
  ["Thêm cự ly và tuyến đường", "Sức chứa, nhóm tuổi, trạm, COT, lịch xuất phát từng wave."],
  ["Nộp hồ sơ xin phép", "Hệ thống xuất file Word để xin dấu mộc; nộp lại bản có dấu khi xong."],
  ["Mời cộng sự", "Cấp quyền Phụ trách chuyên môn qua email, phân nhân viên vào từng trạm và quầy."],
  ["Mở đăng ký", "Giải hiện công khai theo ngày mở đăng ký. Từ đây bạn duyệt đơn và cấp BIB."],
];

/** /quan-ly: vào thẳng giải đang quản lý gần nhất; chưa có giải thì hiện hướng dẫn. */
export default function Page() {
  const s = useSession();
  const router = useRouter();
  const races = useMyRaces(!!s?.user.roles.includes("ORGANIZER"));
  const list = races.data?.items;

  // Phụ trách chuyên môn: vào giải được phân công.
  const ptcm = s && !s.user.roles.includes("ORGANIZER") ? s.assignedRaces?.find((a) => a.chucDanh === "PTCM") : undefined;
  useEffect(() => {
    if (ptcm) router.replace(`/quan-ly/giai/${ptcm.maGiai}`);
  }, [ptcm, router]);

  useEffect(() => {
    if (!list?.length) return;
    const last = lastRace();
    const pick = list.find((r) => r.maGiai === last) ?? list.find((r) => !["FINISHED", "CANCELLED"].includes(r.status)) ?? list[0];
    router.replace(`/quan-ly/giai/${pick.maGiai}`);
  }, [list, router]);

  return (
    <AdminShell active="home">
      {races.isError && <ErrorState error={races.error} onRetry={() => races.refetch()} />}
      {list && list.length === 0 && <FirstRace />}
    </AdminShell>
  );
}

function FirstRace() {
  const { t } = useT();
  return (
    <>
      <h1 style={H1}>{t("Giải đầu tiên của bạn")}</h1>
      <p style={sx("margin:6px 0 0;max-width:62ch;color:#3A4663;text-wrap:pretty")}>{t("Năm cột mốc từ lúc tạo giải đến khi mở đăng ký. Mỗi mốc mở đúng công cụ cần dùng; bạn có thể lưu nháp và quay lại bất cứ lúc nào.")}</p>
      <ol style={sx("list-style:none;margin:28px 0 0;padding:0;position:relative;max-width:720px")}>
        <span aria-hidden="true" style={sx("position:absolute;left:31px;top:8px;bottom:8px;width:4px;background:#E2E8F0")} />
        {GUIDE.map(([title, body], i) => (
          <li key={title} className="fade-up" style={{ ...sx("position:relative;display:flex;gap:24px;align-items:flex-start;padding:0 0 28px"), animationDelay: `${i * 60}ms` }}>
            <span aria-hidden="true" style={sx("flex:none;display:inline-block;width:66px;background:#fff;box-shadow:inset 0 0 0 1.5px #0F1A36;overflow:hidden;text-align:center")}>
              <span style={sx(`display:block;height:10px;background:${i === 0 ? "#FF5A1F" : "#E2E8F0"}`)} />
              <span style={sx("display:block;padding:4px 0 6px;font-weight:900;font-size:26px;line-height:1.1")}>{i + 1}</span>
            </span>
            <span style={sx("padding-top:6px")}>
              <span style={sx("display:block;font-weight:800;font-size:20px")}>{t(title)}</span>
              <span style={sx("display:block;color:#3A4663;max-width:58ch")}>{t(body)}</span>
            </span>
          </li>
        ))}
      </ol>
      <Link href="/quan-ly/tao-giai" style={{ ...btnO, marginLeft: 90, minHeight: 48, padding: "0 28px" }}>{t("Bắt đầu: tạo giải chạy")}</Link>
    </>
  );
}
