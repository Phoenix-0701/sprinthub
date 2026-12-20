"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

/** Đường dẫn con không tồn tại trong khu quản lý giải. */
export default function Missing() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const { t } = useT();
  return (
    <AdminShell maGiai={maGiai} active="">
      <h1 style={sx("margin:0;font-size:26px;font-weight:800")}>{t("Không có mục này")}</h1>
      <p style={sx("margin:8px 0 0;max-width:60ch;color:#3A4663")}>{t("Đường dẫn không đúng.")} <Link href={`/quan-ly/giai/${maGiai}`}>{t("Về tổng quan giải")}</Link>.</p>
    </AdminShell>
  );
}
