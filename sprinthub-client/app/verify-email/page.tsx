"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AuthLayout, JourneyAside } from "@/components/AuthLayout";
import { Notice } from "@/components/ui";
import { errorText } from "@/lib/api";
import { tokenFromHash, verifyEmail } from "@/lib/auth";
import { sx } from "@/lib/sx";

/** Đường dẫn trong email xác minh: /verify-email#token=... (API-02). */
export default function VerifyEmailPage() {
  const [state, setState] = useState<"busy" | "done" | "error">("busy");
  const [msg, setMsg] = useState("");
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const token = tokenFromHash();
    (token ? verifyEmail(token) : Promise.reject(new Error("Đường dẫn xác minh không hợp lệ hoặc thiếu mã.")))
      .then(() => setState("done"))
      .catch((e) => {
        setState("error");
        setMsg(errorText(e));
      });
  }, []);

  return (
    <AuthLayout aside={<JourneyAside />} width={520}>
      {state === "busy" && (
        <div aria-busy="true">
          <h1 style={sx("margin:0;font-size:22px;font-weight:800")}>Đang xác minh email...</h1>
          <span className="skeleton" style={sx("display:block;margin-top:16px;width:100%;height:48px")} />
        </div>
      )}
      {state === "done" && (
        <div>
          <h1 style={sx("margin:0;text-wrap:balance;font-size:22px;font-weight:800;line-height:1.3")}>Xong rồi, sẵn sàng chạy</h1>
          <p style={sx("margin:4px 0 24px;color:#3A4663")}>Tài khoản đã kích hoạt. Hãy đăng nhập, rồi tìm một giải hợp với bạn.</p>
          <div style={sx("display:flex;flex-wrap:wrap;gap:10px")}>
            <Link href="/dang-nhap" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 28px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>Đăng nhập</Link>
            <Link href="/giai" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 24px;border:1.5px solid #0F1A36;font-weight:700;text-decoration:none;border-radius:6px")}>Tìm giải chạy</Link>
          </div>
        </div>
      )}
      {state === "error" && (
        <div>
          <h1 style={sx("margin:0 0 12px;font-size:22px;font-weight:800")}>Chưa xác minh được email</h1>
          <Notice>{msg}</Notice>
          <p style={sx("margin:0 0 16px;color:#3A4663")}>Đường dẫn có thể đã hết hạn hoặc đã dùng. Hãy đăng nhập để gửi lại email xác minh.</p>
          <Link href="/dang-nhap" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 24px;background:#0F1A36;color:#fff;font-weight:700;text-decoration:none;border-radius:6px")}>Về trang đăng nhập</Link>
        </div>
      )}
    </AuthLayout>
  );
}
