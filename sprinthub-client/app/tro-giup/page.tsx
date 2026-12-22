"use client";

import Link from "next/link";
import DocPage from "@/components/DocPage";
import { useT } from "@/lib/i18n";
import { HELP } from "@/lib/site-docs";
import { sx } from "@/lib/sx";

export default function HelpPage() {
  const { t } = useT();
  return (
    <DocPage active="help" title="Trung tâm trợ giúp" intro="Câu trả lời ngắn cho vận động viên, người theo dõi và ban tổ chức." sections={HELP}>
      <section aria-labelledby="lien-he" style={sx("display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 24px;padding:20px;background:#00A896;color:#0F1A36")}>
        <div style={sx("flex:1 1 280px")}>
          <h2 id="lien-he" style={sx("margin:0;font-size:20px")}>{t("Câu hỏi về một giải cụ thể?")}</h2>
          <p style={sx("margin:2px 0 0;font-weight:500")}>{t("Mở trang của giải đó để xem điều lệ và cách liên hệ ban tổ chức.")}</p>
        </div>
        <Link href="/giai" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 18px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none")}>{t("Xem các giải")}</Link>
      </section>
    </DocPage>
  );
}
