"use client";

import { useState } from "react";
import { saveBlob } from "@/lib/api";
import { icsFile } from "@/lib/ics";
import { useT } from "@/lib/i18n";
import type { RaceDetail } from "@/lib/races";
import { sx } from "@/lib/sx";

const btn = sx("flex:1 1 130px;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 12px;background:#fff;color:#0F1A36;border:1.5px solid #0F1A36;font-weight:700;cursor:pointer");

/** Mở bảng chia sẻ của máy; máy không có thì chép đường dẫn. Trả về câu báo cho người dùng. */
export function useShare() {
  const { t } = useT();
  const [note, setNote] = useState("");
  const share = async (title: string, url: string) => {
    setNote("");
    if (navigator.share) {
      try {
        return await navigator.share({ title, url });
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNote(t("Đã chép đường dẫn. Dán vào Zalo, Messenger hoặc email để gửi."));
    } catch {
      setNote(url);
    }
  };
  return { note, share };
}

export default function ShareBar({ r }: { r: RaceDetail }) {
  const { t } = useT();
  const { note, share } = useShare();
  const url = () => `${window.location.origin}/giai/${r.maGiai}`;
  const upcoming = r.thoiGianToChuc && !["FINISHED", "CANCELLED"].includes(r.status);
  const calendar = () => {
    // Bắt đầu từ wave sớm nhất; kéo dài tới giờ đóng trạm muộn nhất, không có thì 4 giờ.
    const starts = r.cuLy.flatMap((d) => d.wave.map((w) => w.scheduledStartTime)).filter(Boolean).sort() as string[];
    const start = starts[0] ?? r.thoiGianToChuc!;
    const cot = Math.max(0, ...r.cuLy.flatMap((d) => d.tram.map((c) => c.gioiHanCotPhut ?? 0))) || 240;
    const end = new Date(new Date(starts[starts.length - 1] ?? start).getTime() + cot * 60_000).toISOString();
    const text = icsFile({ id: r.maGiai, title: r.tenGiai, start, end, place: r.diaDiem ?? "", note: `${r.donViToChuc ?? ""}\n${url()}`.trim(), url: url() });
    saveBlob(new Blob([text], { type: "text/calendar;charset=utf-8" }), "ngay-chay.ics");
  };
  return (
    <div style={sx("margin-top:12px")}>
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px")}>
        <button type="button" onClick={() => share(r.tenGiai, url())} style={btn}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 10.6l6.8-4M8.6 13.4l6.8 4" /></svg>
          {t("Chia sẻ")}
        </button>
        {upcoming && (
          <button type="button" onClick={calendar} style={btn}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 6h18v15H3zM3 11h18M8 3v5M16 3v5" /></svg>
            {t("Thêm vào lịch")}
          </button>
        )}
      </div>
      {note && <p role="status" style={sx("margin:8px 0 0;font-size:14px;font-weight:600;color:#00695E;overflow-wrap:anywhere")}>{note}</p>}
    </div>
  );
}
