import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { coverUrl } from "./cover";

export const OG_SIZE = { width: 1200, height: 630 };

/** Ảnh xem trước khi dán link vào Zalo, Facebook, Messenger: cảnh của giải, tên và các dòng thông tin. */
export async function ogImage({ title, lines, seed, place }: { title: string; lines: string[]; seed: string; place: string | null }) {
  const [heavy, bold] = await Promise.all(
    ["ExtraBold", "Bold"].map((w) => readFile(join(process.cwd(), `assets/fonts/BarlowCondensed-${w}.ttf`))),
  );
  const size = title.length > 44 ? 68 : title.length > 26 ? 84 : 104;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", fontFamily: "Barlow", color: "#0F1A36" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src={coverUrl(seed, place)} width={1200} height={630} style={{ position: "absolute", left: 0, top: 0 }} />
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", padding: "48px 56px", width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", background: "#0F1A36", color: "#fff", padding: "8px 18px", fontSize: 32, fontWeight: 800 }}>
            <div style={{ width: 16, height: 28, marginRight: 14, background: "#FF5A1F" }} />
            SPRINTHUB
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginTop: 26, maxWidth: 1040, padding: "18px 30px 24px", background: "#fff", border: "5px solid #0F1A36", borderTop: "18px solid #FF5A1F" }}>
            <div style={{ fontSize: size, fontWeight: 800, lineHeight: 1.05, textTransform: "uppercase" }}>{title}</div>
            {lines.filter(Boolean).map((l) => (
              <div key={l} style={{ marginTop: 10, fontSize: 38, fontWeight: 700, lineHeight: 1.15 }}>{l}</div>
            ))}
          </div>
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        { name: "Barlow", data: heavy, weight: 800, style: "normal" },
        { name: "Barlow", data: bold, weight: 700, style: "normal" },
      ],
    },
  );
}
