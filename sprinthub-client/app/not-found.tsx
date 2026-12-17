import Link from "next/link";
import SiteFooter from "@/components/SiteFooter";
import { sx } from "@/lib/sx";

export default function NotFound() {
  return (
    <div style={sx("min-height:100vh;display:flex;flex-direction:column")}>
      <main style={sx("flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:48px 16px;text-align:center")}>
        <span aria-hidden="true" style={sx("display:inline-block;min-width:96px;background:#fff;border-radius:6px 6px 2px 2px;box-shadow:inset 0 0 0 1.5px #0F1A36;overflow:hidden")}>
          <span style={sx("display:block;height:12px;background:#FF5A1F")} />
          <span style={sx("display:block;padding:4px 14px 8px;font-weight:900;font-size:36px")}>404</span>
        </span>
        <h1 style={sx("margin:0;font-size:22px;font-weight:800")}>Lạc khỏi đường chạy</h1>
        <p style={sx("margin:0;color:#3A4663")}>Trang này không tồn tại hoặc đã được chuyển.</p>
        <Link href="/" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 20px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none;border-radius:6px")}>Về trang chủ</Link>
      </main>
      <SiteFooter />
    </div>
  );
}
