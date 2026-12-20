"use client";

import Link from "next/link";
import { canManage, useSession } from "@/lib/session";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";

const link = sx("display:inline-flex;align-items:center;min-height:44px;color:#fff;font-weight:600;text-decoration:none");

export default function SiteFooter() {
  const s = useSession();
  const { t } = useT();
  return (
    <footer style={sx("background:#0F1A36;color:#C3CDE0;font-size:14px;line-height:1.5")}>
      {/* Vạch đích ca-rô */}
      <div aria-hidden="true" style={sx("height:12px;background:repeating-conic-gradient(#0F1A36 0 25%,#fff 0 50%) 0 0/12px 12px")} />
      <div style={sx("max-width:1320px;margin:0 auto;padding:6px clamp(12px,2vw,24px);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 24px")}>
        <nav aria-label={t("Liên kết chân trang")} style={sx("display:flex;flex-wrap:wrap;gap:0 16px")}>
          <Link href="/giai" style={link}>{t("Giải chạy")}</Link>
          <Link href="/ket-qua" style={link}>{t("Kết quả")}</Link>
          <Link href="/tra-cuu" style={link}>{t("Tra cứu BIB")}</Link>
          {canManage(s?.user) && <Link href="/quan-ly" style={link}>{t("Tổ chức giải")}</Link>}
        </nav>
        <span style={sx("font-size:13px;color:#C3CDE0")}>{t("Sprinthub, hệ thống điều hành giải chạy")}</span>
      </div>
    </footer>
  );
}
