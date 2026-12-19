"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Shell } from "./ui";
import { useSession } from "@/lib/session";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";
import { PageBand } from "./Scenery";

/** Trang tạm cho các màn sẽ dựng ở đợt sau, để đăng nhập xong không gặp trang 404. */
export default function Upcoming({ title, phase, needLogin = true }: { title: string; phase: string; needLogin?: boolean }) {
  const s = useSession();
  const { t } = useT();
  const router = useRouter();
  useEffect(() => {
    if (needLogin && s === null) router.replace(`/dang-nhap?next=${encodeURIComponent(window.location.pathname)}`);
  }, [s, needLogin, router]);
  return (
    <Shell>
      <PageBand inner="max-width:760px">
        <h1 style={sx("margin:0")}>{title}</h1>
      </PageBand>
      <main style={sx("max-width:760px;margin:0 auto;padding:24px clamp(16px,3vw,48px) 64px")}>
        {s?.user && <p style={sx("margin:6px 0 0;color:#3A4663")}>{t("Xin chào {name}. Vai trò: {roles}.", { name: s.user.hoTen, roles: s.user.roles.join(", ") || t("chưa có") })}</p>}
        <p style={sx("margin:16px 0 24px;color:#3A4663;text-wrap:pretty")}>{t("Màn hình này sẽ được dựng ở {phase} theo bản thiết kế.", { phase })}</p>
        <Link href="/" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 20px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none;border-radius:6px")}>{t("Về trang chủ")}</Link>
      </main>
    </Shell>
  );
}
