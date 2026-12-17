"use client";

import Link from "next/link";
import { canManage, useSession } from "@/lib/session";
import { sx } from "@/lib/sx";

const link = sx("display:inline-flex;align-items:center;min-height:44px;color:#0F1A36;text-decoration:none");

export default function SiteFooter() {
  const s = useSession();
  return (
    <footer style={sx("background:#fff;color:#3A4663;border-top:1px solid #E2E8F0;font-size:14px;line-height:1.5")}>
      <div style={sx("max-width:1320px;margin:0 auto;padding:6px clamp(12px,2vw,24px);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 24px")}>
        <nav aria-label="Liên kết chân trang" style={sx("display:flex;flex-wrap:wrap;gap:0 16px")}>
          <Link href="/giai" style={link}>Giải chạy</Link>
          <Link href="/ket-qua" style={link}>Kết quả</Link>
          <Link href="/tra-cuu" style={link}>Tra cứu BIB</Link>
          {canManage(s?.user) && <Link href="/quan-ly" style={link}>Tổ chức giải</Link>}
        </nav>
        <span style={sx("font-size:13px;color:#56617A")}>Sprinthub, hệ thống điều hành giải chạy</span>
      </div>
    </footer>
  );
}
