"use client";

import { useState } from "react";
import { errorText } from "@/lib/api";
import { refreshAssignments } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

/** API-96: lấy lại phân công sau khi vừa nhận lời mời, không phải đăng nhập lại. */
export default function RefreshAssignments({ dark = false }: { dark?: boolean }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  return (
    <div style={sx("display:grid;gap:8px;justify-items:center")}>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMsg("");
          try {
            const list = await refreshAssignments();
            setMsg(list.length ? "" : t("Chưa thấy phân công mới. Kiểm tra lại lời mời trong email."));
          } catch (e) {
            setMsg(errorText(e));
          } finally {
            setBusy(false);
          }
        }}
        style={sx(`min-height:44px;padding:0 20px;background:${dark ? "#0F1A36" : "#FF5A1F"};color:${dark ? "#fff" : "#0F1A36"};border:none;border-radius:0;font-family:var(--font-display),sans-serif;font-size:17px;font-weight:800;text-transform:uppercase;cursor:pointer`)}
      >
        {t(busy ? "Đang cập nhật…" : "Cập nhật phân công")}
      </button>
      {msg && <p role="status" style={sx("margin:0;color:#3A4663;font-size:14px")}>{msg}</p>}
    </div>
  );
}
