"use client";

import { useT } from "@/lib/i18n";
import Link from "next/link";
import { useState } from "react";
import { AuthLayout, PwInput, RuleList, UpcomingAside } from "@/components/AuthLayout";
import { Notice, btnPrimary, fieldErr, labelStyle } from "@/components/ui";
import { errorText } from "@/lib/api";
import { passwordRules, resetPassword, useHashToken } from "@/lib/auth";
import { session } from "@/lib/session";
import { sx } from "@/lib/sx";

/** Đường dẫn trong email quên mật khẩu: /reset-password#token=... (API-08). Thiết kế chưa có màn này. */
export default function ResetPasswordPage() {
  const [pw, setPw] = useState("");
  const { t } = useT();
  const [pw2, setPw2] = useState("");
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const hash = useHashToken();
  const token = hash ?? "";
  const rules = passwordRules(pw);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rules.every((r) => r.ok) || pw !== pw2) return setTried(true);
    setBusy(true);
    try {
      await resetPassword(token, pw, pw2);
      session.clear();
      setDone(true);
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout aside={<UpcomingAside />}>
      {done ? (
        <div>
          <h1 style={sx("margin:0;font-size:22px;font-weight:800")}>{t("Đã đổi mật khẩu")}</h1>
          <p style={sx("margin:4px 0 24px;color:#3A4663")}>{t("Các phiên đăng nhập cũ đã bị đăng xuất. Hãy đăng nhập lại bằng mật khẩu mới.")}</p>
          <Link href="/dang-nhap" style={sx("display:inline-flex;align-items:center;min-height:48px;padding:0 28px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>{t("Đăng nhập")}</Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <h1 style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3")}>{t("Đặt lại mật khẩu")}</h1>
          <p style={sx("margin:2px 0 18px;color:#3A4663")}>{t("Chọn mật khẩu mới cho tài khoản của bạn.")}</p>
          {hash === "" && <Notice>{t("Đường dẫn không hợp lệ hoặc thiếu mã. Hãy yêu cầu gửi lại từ trang đăng nhập.")}</Notice>}
          {err && <Notice>{err}</Notice>}
          <label data-req htmlFor="pw" style={labelStyle}>{t("Mật khẩu mới")}</label>
          <PwInput id="pw" value={pw} onChange={(v) => { setPw(v); setErr(""); }} autoComplete="new-password" bad={tried && !rules.every((r) => r.ok)} />
          <label data-req htmlFor="pw2" style={{ ...labelStyle, marginTop: 16 }}>{t("Nhập lại mật khẩu mới")}</label>
          <PwInput id="pw2" value={pw2} onChange={(v) => { setPw2(v); setErr(""); }} autoComplete="new-password" bad={tried && pw !== pw2} />
          {tried && pw !== pw2 && <p style={fieldErr}>{t("Hai mật khẩu chưa khớp.")}</p>}
          <RuleList rules={rules} tried={tried} />
          <button type="submit" disabled={busy || !token} style={{ ...btnPrimary, marginTop: 24 }}>{busy ? t("Đang lưu...") : t("Lưu mật khẩu mới")}</button>
        </form>
      )}
    </AuthLayout>
  );
}
