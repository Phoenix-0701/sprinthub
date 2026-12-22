"use client";

import { fmtKm } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { RouteInfo } from "@/lib/route-info";
import { sx } from "@/lib/sx";

const sign = (bg: string, fg: string) => sx(`flex:none;width:72px;padding:4px 0;background:${bg};color:${fg};border:2px solid #0F1A36;font-family:var(--font-display),sans-serif;font-weight:800;font-size:16px;line-height:1.2;text-align:center;text-transform:uppercase`);

/** Lộ trình bằng chữ: nơi xuất phát, các đường và địa điểm đi qua theo thứ tự, đích đến. */
export default function RoutePath({ info, km }: { info: RouteInfo; km: number }) {
  const { t } = useT();
  if (info.mode === "free")
    return (
      <div className="fade-up" style={sx("margin-top:12px;padding:18px 20px;background:#FFE1C9;border:2px solid #0F1A36")}>
        <p style={sx("margin:0;font-weight:800;font-size:22px;line-height:1.2")}>{t("Chạy tự do, đủ {km}", { km: fmtKm(km) })}</p>
        <p style={sx("margin:6px 0 0;max-width:65ch;text-wrap:pretty")}>{t("Giải này không có tuyến cố định. Bạn tự chọn đường chạy, chỉ cần đủ quãng đường của cự ly.")}</p>
        {(info.start || info.finish) && (
          <dl style={sx("display:flex;flex-wrap:wrap;gap:8px 40px;margin:12px 0 0")}>
            {info.start && <div><dt style={sx("font-size:13px")}>{t("Điểm xuất phát")}</dt><dd style={sx("margin:0;font-weight:700")}>{info.start}</dd></div>}
            {info.finish && <div><dt style={sx("font-size:13px")}>{t("Điểm về đích")}</dt><dd style={sx("margin:0;font-weight:700")}>{info.finish}</dd></div>}
          </dl>
        )}
        {info.note && <p style={sx("margin:10px 0 0;max-width:65ch;white-space:pre-line;text-wrap:pretty")}><strong>{t("Quy định:")}</strong> {info.note}</p>}
      </div>
    );
  if (!info.start && !info.finish && !info.via.length) return null;
  return (
    <div className="fade-up route-path">
      {info.start && (
        <div style={sx("display:flex;gap:14px;align-items:center")}>
          <span style={sign("#0F1A36", "#fff")}>Start</span>
          <span><span style={sx("display:block;font-size:13px;color:#56617A")}>{t("Nơi xuất phát")}</span><strong>{info.start}</strong></span>
        </div>
      )}
      {info.via.length > 0 && (
        <div style={sx("display:flex;gap:14px")}>
          <span aria-hidden="true" className="route-stem" />
          <div style={sx("padding:12px 0;min-width:0")}>
            <span style={sx("display:block;margin-bottom:6px;font-size:13px;color:#56617A")}>{t("Đi qua")}</span>
            <ol className="route-via">
              {info.via.map((v, i) => (
                <li key={i}>
                  <span>{v.name}</span>
                  {v.km !== null && v.km > 0 && <small>{t("từ km {km}", { km: fmtKm(v.km).replace(" km", "") })}</small>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
      {info.finish && (
        <div style={sx("display:flex;gap:14px;align-items:center")}>
          <span style={sign("#FF5A1F", "#0F1A36")}>Finish</span>
          <span><span style={sx("display:block;font-size:13px;color:#56617A")}>{t("Đích đến")}</span><strong>{info.finish}</strong></span>
        </div>
      )}
      {info.note && <p style={sx("margin:10px 0 0;color:#3A4663;white-space:pre-line")}>{info.note}</p>}
    </div>
  );
}
