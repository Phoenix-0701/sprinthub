"use client";

import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

/** Đổi cùng organizerTermsVersion ở sprinthub-server/src/races/organizer-terms.ts khi sửa nội dung. */
export const TERMS = [
  "Ban tổ chức tự tạo và tự duyệt giải trên Sprinthub. Sprinthub chỉ cung cấp công cụ, không thẩm định, không cấp phép và không bảo lãnh cho giải chạy.",
  "Hồ sơ và minh chứng (proof) đã được cơ quan có thẩm quyền xác nhận mà Ban tổ chức tải lên phải là bản thật, đúng và đầy đủ. Ban tổ chức không được làm giả, sửa đổi hay dùng văn bản của giải khác.",
  "Ban tổ chức tự chịu toàn bộ trách nhiệm trước pháp luật, vận động viên và bên thứ ba về tính hợp pháp của giải, tính trung thực của hồ sơ và mọi hoạt động tổ chức.",
  "Sprinthub không chịu bất kỳ trách nhiệm pháp lý nào phát sinh từ hồ sơ sai sự thật hoặc hành vi của Ban tổ chức. Ban tổ chức bồi hoàn cho Sprinthub mọi thiệt hại, chi phí phát sinh từ vi phạm của mình.",
  "Sprinthub có quyền ẩn hoặc hủy giải, khóa tài khoản và cung cấp thông tin cho cơ quan nhà nước khi phát hiện hoặc được yêu cầu xử lý vi phạm.",
] as const;

export function OrganizerTerms({ agree, onAgree, error }: { agree: boolean; onAgree: (v: boolean) => void; error?: boolean }) {
  const { t } = useT();
  return (
    <div style={sx(`grid-column:1/-1;margin-top:16px;padding:14px 16px;background:#F8FAFC;border:1px solid ${error ? "#A8340A" : "#CBD5E1"};border-radius:8px`)}>
      <h3 style={sx("margin:0 0 6px;font-size:16px;font-weight:800")}>{t("Điều khoản dành cho Ban tổ chức")}</h3>
      <ol style={sx("margin:0;padding-left:20px;font-size:14px;color:#3A4663;display:grid;gap:4px")}>
        {TERMS.map((x) => <li key={x}>{t(x)}</li>)}
      </ol>
      <label style={sx("display:flex;gap:10px;align-items:flex-start;margin-top:12px;font-weight:600;cursor:pointer")}>
        <input type="checkbox" checked={agree} onChange={(e) => onAgree(e.target.checked)} aria-invalid={error || undefined} style={sx("flex:none;width:20px;height:20px;margin-top:2px;accent-color:#0F1A36")} />
        <span>{t("Tôi đã đọc, hiểu và đồng ý với các điều khoản trên. Tôi cam kết mọi minh chứng gửi lên là đúng sự thật.")}</span>
      </label>
      {error && <p role="alert" style={sx("margin:6px 0 0;color:#A8340A;font-weight:600")}>{t("Bạn cần đồng ý với điều khoản để tạo giải.")}</p>}
    </div>
  );
}
