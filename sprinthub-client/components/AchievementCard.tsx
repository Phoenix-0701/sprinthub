"use client";

import { QRCodeCanvas } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import { drawCard } from "@/lib/achievement";
import { saveBlob } from "@/lib/api";
import { fmtDate, fmtDuration } from "@/lib/format";
import { tr, useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

type Props = {
  maGiai: string; race: string; place: string | null; date: string | null; dist: string; bib: string; name: string;
  chip: number | null; gun: number | null; pace: string | null; rank: number | null; ageRank: number | null;
};

/**
 * Thẻ thành tích để khoe trên mạng xã hội. QR mở trang tra cứu của chính BIB này, nên người xem
 * luôn thấy phiên bản kết quả mới nhất, kể cả khi kết quả được hiệu chỉnh sau khiếu nại.
 */
export default function AchievementCard(p: Props) {
  const { t } = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const qrBox = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"drawing" | "ready" | "error">("drawing");
  const url = open ? `${window.location.origin}/tra-cuu?giai=${p.maGiai}&bib=${encodeURIComponent(p.bib)}` : "";

  useEffect(() => {
    const qr = qrBox.current?.querySelector("canvas");
    if (!open || !canvas.current || !qr) return;
    drawCard(canvas.current, qr, {
      race: p.race, place: p.place, date: fmtDate(p.date), dist: p.dist, bib: p.bib, name: p.name,
      stats: [
        ["Chip Time", fmtDuration(p.chip ?? p.gun)],
        ["Gun Time", fmtDuration(p.gun)],
        ["Pace", p.pace ? p.pace.replace(/\s*\/\s*km$/, "") : "–"],
        [tr("Hạng chung cuộc"), p.rank ? `#${p.rank}` : "–"],
        [tr("Hạng nhóm tuổi"), p.ageRank ? `#${p.ageRank}` : "–"],
      ],
      scan: tr("Quét mã để xem kết quả gốc"),
      verify: tr("Kết quả chính thức do ban tổ chức công bố trên SprintHub"),
    }).then(() => setState("ready"), () => setState("error"));
  }, [open, p.race, p.place, p.date, p.dist, p.bib, p.name, p.chip, p.gun, p.pace, p.rank, p.ageRank]);

  const file = () => new Promise<Blob | null>((ok) => canvas.current!.toBlob(ok, "image/png"));
  const name = `thanh-tich-${p.bib}.png`;
  const share = async () => {
    const blob = await file();
    if (!blob) return;
    const f = new File([blob], name, { type: "image/png" });
    if (navigator.canShare?.({ files: [f] })) {
      try {
        return await navigator.share({ files: [f], title: p.race });
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    saveBlob(blob, name);
  };

  const navy = sx("min-height:44px;padding:0 20px;background:#0F1A36;color:#fff;border:none;font-weight:700;cursor:pointer");
  if (!open)
    return (
      <div style={sx("padding:4px 0 12px")}>
        <button type="button" onClick={() => setOpen(true)} style={navy}>{t("Tạo thẻ thành tích")}</button>
      </div>
    );
  return (
    <section aria-labelledby="the" className="fade-up" style={sx("display:flex;flex-wrap:wrap;gap:16px 32px;align-items:flex-start;padding:16px 0;border-top:1px solid #E2E8F0")}>
      <canvas ref={canvas} role="img" aria-label={t("Thẻ thành tích của {name}, BIB {bib}", { name: p.name, bib: p.bib })} width={1080} height={1350} style={sx("width:min(340px,100%);height:auto;background:#EEF2F7")} />
      <div ref={qrBox} hidden><QRCodeCanvas value={url} size={416} level="M" fgColor="#0F1A36" /></div>
      <div style={sx("flex:1 1 240px;max-width:420px")}>
        <h2 id="the" style={sx("margin:0;font-size:17px;font-weight:800")}>{t("Thẻ thành tích")}</h2>
        <p style={sx("margin:4px 0 14px;color:#3A4663")}>{t("Ảnh dọc để đăng lên mạng xã hội. Mã QR mở đúng trang kết quả của BIB này để người xem tự kiểm tra.")}</p>
        {state === "error" && <p role="alert" style={sx("margin:0 0 12px;color:#A8340A;font-weight:600")}>{t("Chưa vẽ được thẻ. Hãy tải lại trang rồi thử lại.")}</p>}
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
          <button type="button" disabled={state !== "ready"} onClick={async () => { const b = await file(); if (b) saveBlob(b, name); }} style={navy}>{t("Tải ảnh PNG")}</button>
          <button type="button" disabled={state !== "ready"} onClick={share} style={sx("min-height:44px;padding:0 18px;background:#fff;color:#0F1A36;border:1.5px solid #0F1A36;font-weight:700;cursor:pointer")}>{t("Chia sẻ")}</button>
        </div>
      </div>
    </section>
  );
}
