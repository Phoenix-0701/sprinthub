"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api, slowCalls } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

/** Dải báo nhỏ ở chân màn hình khi máy chủ trả lời chậm, thường là lúc nó đang thức dậy. */
export default function WakeNotice() {
  const { t } = useT();
  const waiting = useSyncExternalStore(slowCalls.subscribe, () => slowCalls.count() > 0, () => false);
  // Trang không gọi API (đăng nhập, trợ giúp) thì đánh thức máy chủ sẵn, để thao tác sau không phải chờ.
  useEffect(() => {
    const id = setTimeout(() => {
      if (!slowCalls.any()) api("/health", { auth: false }).catch(() => {});
    }, 1500);
    return () => clearTimeout(id);
  }, []);
  return (
    <div role="status" style={sx("position:fixed;left:0;right:0;bottom:16px;z-index:70;display:flex;justify-content:center;padding:0 16px;pointer-events:none")}>
      {waiting && (
        <div className="fade-up" style={sx("display:flex;align-items:center;gap:12px;max-width:520px;padding:12px 18px;background:#0F1A36;color:#fff;border-left:6px solid #FF5A1F;font-size:15px;box-shadow:0 6px 24px rgba(15,26,54,.28)")}>
          <span className="blink" aria-hidden="true" style={sx("flex:none;width:10px;height:10px;border-radius:50%;background:#FF5A1F")} />
          <span><strong>{t("Máy chủ đang khởi động.")}</strong> {t("Lần mở đầu tiên có thể mất khoảng một phút, trang sẽ tự hiện khi xong.")}</span>
        </div>
      )}
    </div>
  );
}
