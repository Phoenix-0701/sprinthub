"use client";

import { useT } from "@/lib/i18n";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GoogleButton } from "@/components/GoogleButton";
import { AuthLayout, PwInput, UpcomingAside } from "@/components/AuthLayout";
import { Notice, btnNavy, btnPrimary, inputStyle, labelStyle, linkBtn } from "@/components/ui";
import { ApiError, errorText } from "@/lib/api";
import { forgotPassword, login, loginGoogle, resendVerification } from "@/lib/auth";
import { homeFor, session, useSession, type Profile } from "@/lib/session";
import { sx } from "@/lib/sx";

export default function Page() {
  return (
    <Suspense>
      <LoginPage />
    </Suspense>
  );
}

type View = "login" | "forgot" | "sent";

function LoginPage() {
  const router = useRouter();
  const { t } = useT();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [view, setView] = useState<View>("login");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [unverified, setUnverified] = useState(false);
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  /** Trang mở sau khi đăng nhập: `next` nếu là đường dẫn trong trang này, không thì trang chính của vai trò. */
  const target = (user: Profile) => {
    const next = params.get("next") ?? "";
    const local = next.startsWith("/") && !next.startsWith("//") &&
      !next.includes("\\") && URL.canParse(next, window.location.origin) &&
      new URL(next, window.location.origin).origin === window.location.origin;
    return local ? next : homeFor(user);
  };
  // Mở trang này khi vẫn còn phiên thì vào thẳng, không bắt đăng nhập lại.
  const s = useSession();
  const [had] = useState(() => !!session.get());
  useEffect(() => {
    if (had && s) router.replace(target(s.user));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ xét phiên có sẵn lúc mở trang
  }, [had, s]);

  const signIn = async (credential?: string) => {
    if (busy) return;
    setInfo("");
    setUnverified(false);
    setErr("");
    if (!credential && (!email || !pw)) return setErr(t("Hãy nhập cả email và mật khẩu."));
    setBusy(true);
    try {
      const r = credential ? await loginGoogle(credential) : await login(email.trim(), pw);
      qc.clear();
      router.push(target(r.user));
    } catch (e) {
      setUnverified(e instanceof ApiError && e.code === "EMAIL_NOT_VERIFIED");
      setErr(e instanceof ApiError && e.code === "GOOGLE_LINK_REQUIRED"
        ? t("Email này đã có tài khoản. Đăng nhập bằng mật khẩu, mở Trang của tôi → Hồ sơ và tài khoản, rồi chọn Liên kết Google.")
        : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const doResend = async () => {
    try {
      const r = await resendVerification(email.trim());
      setErr("");
      setUnverified(false);
      setInfo(r.message || t("Đã gửi lại email xác minh. Hãy kiểm tra hộp thư."));
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const doForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr(t("Email chưa đúng định dạng."));
    setBusy(true);
    try {
      await forgotPassword(email.trim());
      setErr("");
      setView("sent");
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout aside={<UpcomingAside />}>
      {view === "login" && (
        <form onSubmit={(e) => { e.preventDefault(); void signIn(); }} noValidate>
          <h1 style={sx("margin:0;font-size:26px;font-weight:900;line-height:1.25")}>{t("Đăng nhập")}</h1>
          <p style={sx("margin:4px 0 28px;color:#3A4663")}>
            {t("Chưa có tài khoản?")} <Link href="/dang-ky" style={sx("font-weight:600")}>{t("Tạo tài khoản")}</Link>
          </p>
          {params.get("next") && !err && <Notice tone="info">{t("Hãy đăng nhập để tiếp tục.")}</Notice>}
          {info && <Notice tone="ok">{info}</Notice>}
          {err && <Notice>{err}</Notice>}
          {unverified && (
            <button type="button" onClick={doResend} style={sx("min-height:36px;margin:-4px 0 12px;padding:0;background:none;border:none;font-weight:700;color:#0F1A36;text-decoration:underline;cursor:pointer")}>
              {t("Gửi lại email xác minh")}
            </button>
          )}
          <label data-req htmlFor="email" style={labelStyle}>Email</label>
          <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} style={inputStyle()} />
          <div style={sx("display:flex;justify-content:space-between;align-items:center;margin-top:16px;margin-bottom:6px")}>
            <label data-req htmlFor="pw" style={sx("font-weight:600;font-size:14px")}>{t("Mật khẩu")}</label>
            <button type="button" onClick={() => { setView("forgot"); setErr(""); }} style={sx("min-height:36px;padding:0;background:none;border:none;font-size:13px;font-weight:600;color:#0F1A36;text-decoration:underline;cursor:pointer")}>{t("Quên mật khẩu?")}</button>
          </div>
          <PwInput id="pw" value={pw} onChange={(v) => { setPw(v); setErr(""); }} autoComplete="current-password" />
          <button type="submit" disabled={busy} style={{ ...btnPrimary, marginTop: 24 }}>{busy ? t("Đang đăng nhập...") : t("Đăng nhập")}</button>
          <GoogleButton busy={busy} onCredential={signIn} />
          <p style={sx("margin:14px 0 0;font-size:13px;color:#56617A;text-wrap:pretty")}>
            {t("Sau khi đăng nhập, bạn được đưa tới trang phù hợp với vai trò: VĐV tới Trang của tôi, Ban tổ chức và Phụ trách chuyên môn tới Trang quản lý, nhân viên tới công việc tại quầy hoặc trạm.")}
          </p>
        </form>
      )}
      {view === "forgot" && (
        <form onSubmit={doForgot} noValidate>
          <h1 style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3")}>{t("Quên mật khẩu")}</h1>
          <p style={sx("margin:2px 0 14px;color:#3A4663")}>{t("Nhập email của bạn, chúng tôi gửi đường dẫn đặt lại mật khẩu.")}</p>
          {err && <Notice>{err}</Notice>}
          <label data-req htmlFor="femail" style={labelStyle}>Email</label>
          <input id="femail" type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} style={inputStyle()} />
          <button type="submit" disabled={busy} style={{ ...btnPrimary, minHeight: 48, marginTop: 14 }}>{busy ? t("Đang gửi...") : t("Gửi đường dẫn")}</button>
          <button type="button" onClick={() => { setView("login"); setErr(""); }} style={sx("width:100%;min-height:44px;margin-top:4px;background:none;border:none;font-weight:600;color:#0F1A36;cursor:pointer")}>{t("Quay lại đăng nhập")}</button>
        </form>
      )}
      {view === "sent" && (
        <div>
          <h1 style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3")}>{t("Kiểm tra email")}</h1>
          <p style={sx("margin:2px 0 14px;color:#3A4663;text-wrap:pretty")}>{t("Nếu email này đã đăng ký, bạn sẽ nhận được đường dẫn đặt lại mật khẩu trong vài phút. Nhớ xem cả thư mục spam.")}</p>
          <button type="button" onClick={() => setView("login")} style={btnNavy}>{t("Quay lại đăng nhập")}</button>
          <button type="button" onClick={() => setView("forgot")} style={{ ...linkBtn, marginTop: 8 }}>{t("Gửi lại đường dẫn")}</button>
        </div>
      )}
    </AuthLayout>
  );
}
