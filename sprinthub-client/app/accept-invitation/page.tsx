"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthLayout, UpcomingAside } from "@/components/AuthLayout";
import { Notice, btnPrimary } from "@/components/ui";
import { errorText } from "@/lib/api";
import { acceptInvitation, refreshAssignments, useHashToken } from "@/lib/auth";
import { useSession } from "@/lib/session";
import { sx } from "@/lib/sx";

/** Đường dẫn mời làm Phụ trách chuyên môn hoặc Staff: /accept-invitation#token=... (API-11). Thiết kế chưa có màn này. */
export default function AcceptInvitationPage() {
  const s = useSession();
  const [err, setErr] = useState("");
  const [done, setDone] = useState<null | { chucDanh: string; message: string; maGiai: string }>(null);
  const [busy, setBusy] = useState(false);
  const hash = useHashToken();
  const token = hash ?? "";
  const next = `/accept-invitation${token ? `#token=${token}` : ""}`;

  const accept = async () => {
    setBusy(true);
    try {
      const r = await acceptInvitation(token);
      await refreshAssignments().catch(() => undefined);
      setDone(r);
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout aside={<UpcomingAside />}>
      <h1 style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3")}>Lời mời tham gia ban tổ chức</h1>
      {done ? (
        <>
          <p style={sx("margin:4px 0 20px;color:#3A4663")}>{done.message || "Bạn đã nhận lời mời."} Vai trò: {done.chucDanh === "PTCM" ? "Phụ trách chuyên môn" : "Staff"}.</p>
          <p style={sx("margin:0 0 16px;color:#3A4663")}>Quyền mới đã được cập nhật vào phiên đăng nhập của bạn.</p>
          <Link href={done.chucDanh === "PTCM" ? `/quan-ly/giai/${done.maGiai}` : "/staff"} style={sx("display:inline-flex;align-items:center;min-height:48px;padding:0 28px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;text-transform:uppercase;font-family:'Barlow Condensed',system-ui,sans-serif")}>{done.chucDanh === "PTCM" ? "Vào khu quản lý giải" : "Vào màn nhân viên"}</Link>
        </>
      ) : (
        <>
          <p style={sx("margin:4px 0 20px;color:#3A4663;text-wrap:pretty")}>Ban tổ chức mời bạn làm Phụ trách chuyên môn hoặc Staff cho một giải. Bấm nhận lời mời để bắt đầu.</p>
          {hash === "" && <Notice>Đường dẫn không hợp lệ hoặc thiếu mã mời.</Notice>}
          {err && <Notice>{err}</Notice>}
          {s === null ? (
            <Link href={`/dang-nhap?next=${encodeURIComponent(next)}`} style={sx("display:flex;align-items:center;justify-content:center;min-height:52px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>Đăng nhập để nhận lời mời</Link>
          ) : (
            <button type="button" disabled={!token || busy || !s} onClick={accept} style={btnPrimary}>{busy ? "Đang xử lý..." : "Nhận lời mời"}</button>
          )}
        </>
      )}
    </AuthLayout>
  );
}
