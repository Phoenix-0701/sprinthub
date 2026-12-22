"use client";

import { useT } from "@/lib/i18n";
import { ORGANIZER_TERMS } from "@/lib/site-docs";
import { sx } from "@/lib/sx";

export function OrganizerTerms({ agree, onAgree, error }: { agree: boolean; onAgree: (v: boolean) => void; error?: boolean }) {
  const { t } = useT();
  return (
    <div style={sx(`grid-column:1/-1;margin-top:16px;padding:14px 16px;background:#F8FAFC;border:1px solid ${error ? "#A8340A" : "#CBD5E1"};border-radius:8px`)}>
      <h3 style={sx("margin:0 0 6px;font-size:16px;font-weight:800")}>{t("Điều khoản dành cho Ban tổ chức")}</h3>
      <ol style={sx("margin:0;padding-left:20px;font-size:14px;color:#3A4663;display:grid;gap:4px")}>
        {ORGANIZER_TERMS.map((x) => <li key={x}>{t(x)}</li>)}
      </ol>
      <label style={sx("display:flex;gap:10px;align-items:flex-start;margin-top:12px;font-weight:600;cursor:pointer")}>
        <input type="checkbox" checked={agree} onChange={(e) => onAgree(e.target.checked)} aria-invalid={error || undefined} style={sx("flex:none;width:20px;height:20px;margin-top:2px;accent-color:#0F1A36")} />
        <span>{t("Tôi đã đọc, hiểu và đồng ý với các điều khoản trên. Tôi cam kết mọi minh chứng gửi lên là đúng sự thật.")}</span>
      </label>
      {error && <p role="alert" style={sx("margin:6px 0 0;color:#A8340A;font-weight:600")}>{t("Bạn cần đồng ý với điều khoản để tạo giải.")}</p>}
    </div>
  );
}
