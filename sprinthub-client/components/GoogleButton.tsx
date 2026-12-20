"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { googleConfig, type GoogleConfig } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

type GoogleSdk = {
  initialize: (options: {
    client_id: string;
    nonce: string;
    callback: (response: { credential: string }) => void;
  }) => void;
  renderButton: (node: HTMLElement, options: { type: "standard"; theme: "outline"; size: "large"; text: "signin_with" | "continue_with" }) => void;
};

export function GoogleButton({ onCredential, link = false, busy }: {
  onCredential: (credential: string) => Promise<void>;
  link?: boolean;
  busy: boolean;
}) {
  const { t } = useT();
  const [config, setConfig] = useState<GoogleConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(!link);
  const target = useRef<HTMLDivElement>(null);
  const receive = useRef(onCredential);
  useEffect(() => { receive.current = onCredential; }, [onCredential]);

  useEffect(() => {
    const controller = new AbortController();
    googleConfig(controller.signal).then((value) => {
      if (!controller.signal.aborted) setConfig(value);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  function render() {
    const sdk = (window as Window & { google?: { accounts: { id: GoogleSdk } } }).google?.accounts.id;
    const node = target.current;
    if (!node || !config?.clientId || !config.nonce) return;
    if (!sdk) return setFailed(true);
    try {
      sdk.initialize({
        client_id: config.clientId,
        nonce: config.nonce,
        callback: ({ credential }) => {
          if (node.isConnected && credential && !node.closest("[inert]")) void receive.current(credential);
        },
      });
      sdk.renderButton(node, { type: "standard", size: "large", theme: "outline", text: link ? "continue_with" : "signin_with" });
    } catch {
      setFailed(true);
    }
  }

  if (failed) return <p role="status">{t("Chưa tải được đăng nhập Google. Hãy tải lại trang hoặc dùng mật khẩu.")}</p>;
  if (!config?.clientId || !config.nonce) return null;
  return (
    <div style={sx("margin-top:16px")} inert={busy}>
      {!expanded ? (
        <button type="button" onClick={() => setExpanded(true)} style={sx("background:white;border:1px solid #8391A8;border-radius:6px;padding:10px 16px;font-weight:700;color:#0F1A36;cursor:pointer")}>
          {t("Liên kết Google")}
        </button>
      ) : (
        <>
          {link && <p style={sx("margin:0 0 8px;font-size:14px")}>{t("Chọn tài khoản Google có cùng địa chỉ email ở trên để liên kết.")}</p>}
          <div ref={target} />
          <Script
            src="https://accounts.google.com/gsi/client"
            strategy="afterInteractive"
            referrerPolicy={window.location.hostname === "localhost" ? "no-referrer-when-downgrade" : "strict-origin-when-cross-origin"}
            onReady={render}
            onError={() => setFailed(true)}
          />
        </>
      )}
    </div>
  );
}
