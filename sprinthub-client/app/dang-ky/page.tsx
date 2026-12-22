"use client";

import { useT } from "@/lib/i18n";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AuthLayout, JourneyAside, PwInput, RuleList } from "@/components/AuthLayout";
import { Notice, btnPrimary, fieldErr, inputStyle, labelStyle, linkBtn } from "@/components/ui";
import { errorText } from "@/lib/api";
import { passwordRules, register, resendVerification } from "@/lib/auth";
import { homeFor, useSession } from "@/lib/session";
import { sx } from "@/lib/sx";

export default function Page() {
  return (
    <Suspense>
      <RegisterPage />
    </Suspense>
  );
}

function RegisterPage() {
  const [view, setView] = useState<"form" | "verify">("form");
  const s = useSession();
  const router = useRouter();
  // Đã đăng nhập thì không cần tạo tài khoản nữa.
  useEffect(() => {
    if (s) router.replace(homeFor(s.user));
  }, [s, router]);
  const { t } = useT();
  const [f, setF] = useState({ name: "", email: "", phone: "", pw: "", pw2: "" });
  const [role, setRole] = useState<"RUNNER" | "ORGANIZER">(useSearchParams().get("vaiTro") === "ORGANIZER" ? "ORGANIZER" : "RUNNER");
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState("");

  const set = (k: keyof typeof f) => (v: string) => { setF({ ...f, [k]: v }); setErr(""); };
  const emailOk = /^\S+@\S+\.\S+$/.test(f.email.trim());
  const phone = f.phone.replace(/[\s.]/g, "");
  const phoneOk = /^\+?[0-9]{9,15}$/.test(phone);
  const rules = passwordRules(f.pw);
  const pwOk = rules.every((r) => r.ok);
  const e = {
    name: tried && !f.name.trim() ? t("Hãy nhập họ tên.") : "",
    email: tried && !emailOk ? t("Email chưa đúng định dạng.") : "",
    phone: tried && !phoneOk ? t("Số điện thoại gồm 9 đến 15 chữ số.") : "",
    pw2: tried && f.pw !== f.pw2 ? t("Hai mật khẩu chưa khớp.") : "",
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!(f.name.trim() && emailOk && phoneOk && pwOk && f.pw === f.pw2)) return setTried(true);
    setBusy(true);
    try {
      await register({ email: f.email.trim(), password: f.pw, confirmPassword: f.pw2, hoTen: f.name.trim(), sdt: phone, vaiTro: role });
      setTried(false);
      setView("verify");
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      await resendVerification(f.email.trim());
      setResent(t("Đã gửi lại email xác minh."));
    } catch (x) {
      setResent(errorText(x));
    }
  };

  return (
    <AuthLayout aside={<JourneyAside />} width={520}>
      {view === "form" && (
        <form onSubmit={submit} noValidate>
          <h1 style={sx("margin:0;text-wrap:balance;font-size:26px;font-weight:900;line-height:1.25")}>{t("Tạo tài khoản")}</h1>
          <p style={sx("margin:4px 0 28px;color:#3A4663")}>{t("Đã có tài khoản?")} <Link href="/dang-nhap" style={sx("font-weight:600")}>{t("Đăng nhập")}</Link></p>
          {err && <Notice>{err}</Notice>}
          <fieldset style={sx("border:none;margin:0 0 20px;padding:0")}>
            <legend style={{ ...labelStyle, padding: 0 }}>{t("Bạn dùng SprintHub để làm gì?")}</legend>
            <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px")}>
              {([
                ["RUNNER", "Chạy bộ", "Tìm giải, đăng ký và xem kết quả của bạn."],
                ["ORGANIZER", "Tổ chức giải chạy", "Tạo và tự duyệt giải chạy của bạn. Vẫn đăng ký chạy được như VĐV."],
              ] as const).map(([id, label, body]) => (
                <label key={id} style={sx(`display:flex;gap:10px;align-items:flex-start;padding:12px;background:#fff;border:2px solid ${role === id ? "#0F1A36" : "#E2E8F0"};border-radius:8px;cursor:pointer;transition:border-color .2s`)}>
                  <input type="radio" name="vaiTro" checked={role === id} onChange={() => setRole(id)} style={sx("flex:none;width:20px;height:20px;accent-color:#0F1A36;margin:2px 0 0")} />
                  <span><span style={sx("display:block;font-weight:700")}>{t(label)}</span><span style={sx("display:block;color:#3A4663;font-size:14px")}>{t(body)}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px")}>
            <div style={sx("grid-column:1/-1")}>
              <label data-req htmlFor="ht" style={labelStyle}>{t("Họ tên")}</label>
              <input aria-required="true" id="ht" autoComplete="name" value={f.name} onChange={(x) => set("name")(x.target.value)} style={inputStyle(!!e.name)} />
              {e.name && <p style={fieldErr}>{e.name}</p>}
            </div>
            <div>
              <label data-req htmlFor="em" style={labelStyle}>Email</label>
              <input aria-required="true" id="em" type="email" autoComplete="email" value={f.email} onChange={(x) => set("email")(x.target.value)} style={inputStyle(!!e.email)} />
              {e.email && <p style={fieldErr}>{e.email}</p>}
            </div>
            <div>
              <label data-req htmlFor="sdt" style={labelStyle}>{t("Số điện thoại")}</label>
              <input aria-required="true" id="sdt" type="tel" autoComplete="tel" value={f.phone} onChange={(x) => set("phone")(x.target.value)} style={inputStyle(!!e.phone)} />
              {e.phone && <p style={fieldErr}>{e.phone}</p>}
            </div>
            <div>
              <label data-req htmlFor="pw" style={labelStyle}>{t("Mật khẩu")}</label>
              <PwInput id="pw" value={f.pw} onChange={set("pw")} autoComplete="new-password" bad={tried && !pwOk} />
            </div>
            <div>
              <label data-req htmlFor="pw2" style={labelStyle}>{t("Xác nhận mật khẩu")}</label>
              <PwInput id="pw2" value={f.pw2} onChange={set("pw2")} autoComplete="new-password" bad={!!e.pw2} />
              {e.pw2 && <p style={fieldErr}>{e.pw2}</p>}
            </div>
          </div>
          <RuleList rules={rules} tried={tried} />
          <button type="submit" disabled={busy} style={{ ...btnPrimary, marginTop: 24 }}>{busy ? t("Đang tạo tài khoản...") : t("Tạo tài khoản")}</button>
          <p style={sx("margin:12px 0 0;font-size:14px;color:#56617A;text-wrap:pretty")}>{t("Bạn chưa cần điền ngày sinh hay giới tính. Khi đăng ký giải đầu tiên, hệ thống mới hỏi những thông tin đó.")}</p>
        </form>
      )}
      {view === "verify" && (
        <div>
          <h1 style={sx("margin:0;text-wrap:balance;font-size:22px;font-weight:800;line-height:1.3")}>{t("Xác minh email")}</h1>
          <p style={sx("margin:4px 0 24px;color:#3A4663;text-wrap:pretty")}>
            {t("Chúng tôi vừa gửi đường dẫn xác minh đến")} <strong>{f.email}</strong>. {t("Mở email và bấm vào đường dẫn để kích hoạt tài khoản. Nhớ xem cả thư mục spam.")}
          </p>
          <div aria-hidden="true" style={sx("display:flex;align-items:center;justify-content:center;height:96px;background:#fff;border:2px solid #0F1A36;border-radius:8px")}>
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#0F1A36" strokeWidth="1.6"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" stroke="#FF5A1F" /></svg>
          </div>
          {resent && <p role="status" style={sx("margin:10px 0 0;font-weight:600;color:#00695E")}>{resent}</p>}
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px 24px;margin-top:8px")}>
            <button type="button" onClick={resend} style={linkBtn}>{t("Gửi lại email")}</button>
            <button type="button" onClick={() => { setView("form"); setResent(""); }} style={linkBtn}>{t("Sửa địa chỉ email")}</button>
            <Link href="/dang-nhap" style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:600")}>{t("Đã xác minh, đăng nhập")}</Link>
          </div>
        </div>
      )}
    </AuthLayout>
  );
}
