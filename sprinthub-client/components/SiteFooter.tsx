"use client";

import Link from "next/link";
import { canManage, useSession } from "@/lib/session";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";
import { Logo } from "./Brand";

/** Không đặt email hỗ trợ, mạng xã hội hay thông tin công ty ở đây khi chưa có thật (xem PRODUCT.md). */
export default function SiteFooter() {
  const s = useSession();
  const { t } = useT();
  const isOrg = !!s?.user.roles.includes("ORGANIZER");
  const cols: [string, [string, string][]][] = [
    ["Vận động viên", [
      ["Tìm giải chạy", "/giai"],
      ["Kết quả và xếp hạng", "/ket-qua"],
      ["Tra cứu BIB", "/tra-cuu"],
      ...(s ? [["Giải của tôi", "/cua-toi"] as [string, string]] : []),
    ]],
    ["Ban tổ chức", [
      ...(canManage(s?.user) ? [["Trang quản lý", "/quan-ly"] as [string, string]] : []),
      ...(isOrg ? [["Tạo giải mới", "/quan-ly/tao-giai"] as [string, string]] : []),
      ...(s === null ? [["Mở tài khoản ban tổ chức", "/dang-ky?vaiTro=ORGANIZER"] as [string, string]] : []),
      ["Cách tổ chức một giải", "/tro-giup#to-chuc"],
      ["Điều khoản ban tổ chức", "/dieu-khoan#ban-to-chuc"],
    ]],
    ["Hỗ trợ", [
      ["Trung tâm trợ giúp", "/tro-giup"],
      ["Thanh toán lệ phí", "/tro-giup#thanh-toan"],
      ["Nhận race-kit", "/tro-giup#race-kit"],
      ["Khiếu nại kết quả", "/tro-giup#ket-qua"],
    ]],
    ["Pháp lý", [
      ["Điều khoản sử dụng", "/dieu-khoan"],
      ["Chính sách bảo mật", "/bao-mat"],
    ]],
  ];
  return (
    <footer style={sx("background:#0F1A36;color:#C3CDE0;font-size:15px;line-height:1.5")}>
      {/* Vạch đích ca-rô */}
      <div aria-hidden="true" style={sx("height:12px;background:repeating-conic-gradient(#0F1A36 0 25%,#fff 0 50%) 0 0/12px 12px")} />
      <div style={sx("max-width:1320px;margin:0 auto;padding:0 clamp(16px,3vw,48px)")}>
        <div className="ft-grid" style={sx("padding:36px 0 32px")}>
          <div className="ft-brand">
            <Logo size={30} />
            <p style={sx("margin:8px 0 0;max-width:36ch;text-wrap:pretty")}>{t("Đăng ký giải, nhận BIB, theo dõi ngày chạy và xem kết quả bấm giờ bằng chip ở một nơi.")}</p>
          </div>
          {cols.map(([title, links]) => (
            <nav key={title} aria-label={t(title)}>
              <h2 style={sx("margin:0 0 6px;font-size:17px;line-height:1.3;color:#FF8A66")}>{t(title)}</h2>
              <ul style={sx("list-style:none;margin:0;padding:0")}>
                {links.map(([label, href]) => (
                  <li key={href}><Link className="ft-link" href={href}>{t(label)}</Link></li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div style={sx("display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 24px;padding:16px 0 20px;border-top:1px solid #2A3A63;font-size:14px")}>
          <span>© {new Date().getFullYear()} <span style={sx("color:#fff;font-weight:600")}>{t("SprintHub - Hệ thống điều hành giải chạy")}</span></span>
          <span>{t("Lệ phí chuyển thẳng cho ban tổ chức giải. SprintHub không thu hộ.")}</span>
        </div>
      </div>
    </footer>
  );
}
