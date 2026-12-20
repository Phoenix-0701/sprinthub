"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthLayout, PwInput, UpcomingAside } from "@/components/AuthLayout";
import { Notice, btnNavy, btnPrimary, inputStyle, labelStyle, linkBtn } from "@/components/ui";
import { ApiError, errorText } from "@/lib/api";
import { forgotPassword, login, resendVerification } from "@/lib/auth";
import { homeFor } from "@/lib/session";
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
  const params = useSearchParams();
  const [view, setView] = useState<View>("login");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [unverified, setUnverified] = useState(false);
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  const doLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfo("");
    setUnverified(false);
    if (!email || !pw) return setErr("Hãy nhập cả email và mật khẩu.");
    setBusy(true);
    try {
      const r = await login(email.trim(), pw);
      const next = params.get("next");
      router.push(next && next.startsWith("/") ? next : homeFor(r.user));
    } catch (e) {
      setUnverified(e instanceof ApiError && e.code === "EMAIL_NOT_VERIFIED");
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const doResend = async () => {
    try {
      const r = await resendVerification(email.trim());
      setErr("");
      setUnverified(false);
      setInfo(r.message || "Đã gửi lại email xác minh. Hãy kiểm tra hộp thư.");
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const doForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr("Email chưa đúng định dạng.");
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
        <form onSubmit={doLogin} noValidate>
          <h1 style={sx("margin:0;font-size:26px;font-weight:900;line-height:1.25")}>Đăng nhập</h1>
          <p style={sx("margin:4px 0 28px;color:#3A4663")}>
            Chưa có tài khoản? <Link href="/dang-ky" style={sx("font-weight:600")}>Tạo tài khoản</Link>
          </p>
          {params.get("next") && !err && <Notice tone="info">Hãy đăng nhập để tiếp tục.</Notice>}
          {info && <Notice tone="ok">{info}</Notice>}
          {err && <Notice>{err}</Notice>}
          {unverified && (
            <button type="button" onClick={doResend} style={sx("min-height:36px;margin:-4px 0 12px;padding:0;background:none;border:none;font-weight:700;color:#0F1A36;text-decoration:underline;cursor:pointer")}>
              Gửi lại email xác minh
            </button>
          )}
          <label data-req htmlFor="email" style={labelStyle}>Email</label>
          <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} style={inputStyle()} />
          <div style={sx("display:flex;justify-content:space-between;align-items:center;margin-top:16px;margin-bottom:6px")}>
            <label data-req htmlFor="pw" style={sx("font-weight:600;font-size:14px")}>Mật khẩu</label>
            <button type="button" onClick={() => { setView("forgot"); setErr(""); }} style={sx("min-height:36px;padding:0;background:none;border:none;font-size:13px;font-weight:600;color:#0F1A36;text-decoration:underline;cursor:pointer")}>Quên mật khẩu?</button>
          </div>
          <PwInput id="pw" value={pw} onChange={(v) => { setPw(v); setErr(""); }} autoComplete="current-password" />
          <button type="submit" disabled={busy} style={{ ...btnPrimary, marginTop: 24 }}>{busy ? "Đang đăng nhập..." : "Đăng nhập"}</button>
          <p style={sx("margin:14px 0 0;font-size:13px;color:#56617A;text-wrap:pretty")}>
            Sau khi đăng nhập, bạn được đưa tới trang phù hợp với vai trò: Runner tới Trang của tôi, Organizer và Phụ trách chuyên môn tới Trang quản lý, Staff tới công việc tại quầy hoặc trạm.
          </p>
        </form>
      )}
      {view === "forgot" && (
        <form onSubmit={doForgot} noValidate>
          <h1 style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3")}>Quên mật khẩu</h1>
          <p style={sx("margin:2px 0 14px;color:#3A4663")}>Nhập email của bạn, chúng tôi gửi đường dẫn đặt lại mật khẩu.</p>
          {err && <Notice>{err}</Notice>}
          <label data-req htmlFor="femail" style={labelStyle}>Email</label>
          <input id="femail" type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} style={inputStyle()} />
          <button type="submit" disabled={busy} style={{ ...btnPrimary, minHeight: 48, marginTop: 14 }}>{busy ? "Đang gửi..." : "Gửi đường dẫn"}</button>
          <button type="button" onClick={() => { setView("login"); setErr(""); }} style={sx("width:100%;min-height:44px;margin-top:4px;background:none;border:none;font-weight:600;color:#0F1A36;cursor:pointer")}>Quay lại đăng nhập</button>
        </form>
      )}
      {view === "sent" && (
        <div>
          <h1 style={sx("margin:0;font-size:22px;font-weight:800;line-height:1.3")}>Kiểm tra email</h1>
          <p style={sx("margin:2px 0 14px;color:#3A4663;text-wrap:pretty")}>Nếu email này đã đăng ký, bạn sẽ nhận được đường dẫn đặt lại mật khẩu trong vài phút. Nhớ xem cả thư mục spam.</p>
          <button type="button" onClick={() => setView("login")} style={btnNavy}>Quay lại đăng nhập</button>
          <button type="button" onClick={() => setView("forgot")} style={{ ...linkBtn, marginTop: 8 }}>Gửi lại đường dẫn</button>
        </div>
      )}
    </AuthLayout>
  );
}
