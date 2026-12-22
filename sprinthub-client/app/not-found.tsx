"use client";

import Link from "next/link";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";
import { HeroScene, SKY } from "@/components/Scenery";

export default function NotFound() {
  const { t } = useT();
  return (
    <div style={sx("min-height:100vh;display:flex;flex-direction:column")}>
      <SiteHeader hideSearch />
      <main id="noi-dung" tabIndex={-1} style={sx(`position:relative;overflow:hidden;flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:48px 16px 240px;text-align:center;background:${SKY};color:#0F1A36`)}>
        <div aria-hidden="true" style={sx("position:absolute;left:0;right:0;bottom:0;height:220px")}><HeroScene /></div>
        <span aria-hidden="true" style={sx("display:inline-block;min-width:96px;background:#fff;border-radius:6px 6px 2px 2px;box-shadow:inset 0 0 0 2px #0F1A36,0 4px 0 #0F1A36;overflow:hidden;position:relative")}>
          <span style={sx("display:block;height:12px;background:#FF5A1F")} />
          <span style={sx("display:block;padding:4px 14px 8px;font-weight:900;font-size:36px")}>404</span>
        </span>
        <h1 style={sx("margin:0;position:relative")}>{t("Lạc khỏi đường chạy")}</h1>
        <p style={sx("margin:0;position:relative;font-weight:600")}>{t("Trang này không tồn tại hoặc đã được chuyển.")}</p>
        <Link href="/" style={sx("position:relative;display:inline-flex;align-items:center;min-height:44px;padding:0 20px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none;border-radius:6px")}>{t("Về trang chủ")}</Link>
      </main>
      <SiteFooter />
    </div>
  );
}
