"use client";

import type { CSSProperties, ReactNode } from "react";
import { sx } from "@/lib/sx";

/**
 * Phong cảnh nhận diện của SprintHub: bầu trời cam, núi, đồi teal và một con
 * đường uốn lượn có phối cảnh (gần rộng, xa hẹp). Toạ độ tính trong viewBox
 * VW x vh; SVG giãn theo khung (preserveAspectRatio none) nên một điểm trên
 * đường luôn nằm ở (x / VW) phần trăm ngang, (y / vh) phần trăm dọc.
 */
export const VW = 1440;
export const SKY = "linear-gradient(180deg,#FF6A30 0%,#FF8A55 60%,#FFB08A 100%)";

export type Road = { vh: number; y: (x: number) => number; area: string; mid: string };

export function makeRoad({ vh, base, rise, wave, near, far }: { vh: number; base: number; rise: number; wave: number; near: number; far: number }): Road {
  const y = (x: number) => {
    const t = x / VW;
    return base - rise * t - wave * Math.sin(t * Math.PI * 2.2);
  };
  const w = (x: number) => near - (near - far) * (x / VW);
  const xs = Array.from({ length: 61 }, (_, i) => -30 + (i * (VW + 60)) / 60);
  const top = xs.map((x) => `${x.toFixed(1)},${(y(x) - w(x) / 2).toFixed(1)}`);
  const bot = xs.map((x) => `${x.toFixed(1)},${(y(x) + w(x) / 2).toFixed(1)}`).reverse();
  return { vh, y, area: `M${top.join(" L")} L${bot.join(" L")} Z`, mid: `M${xs.map((x) => `${x.toFixed(1)},${y(x).toFixed(1)}`).join(" L")}` };
}

/** Đường lớn của hero trang chủ: lên dốc rõ. */
export const HERO_ROAD = makeRoad({ vh: 300, base: 272, rise: 150, wave: 22, near: 54, far: 18 });
/** Đường thấp cho dải dưới tiêu đề các trang. */
export const STRIP_ROAD = makeRoad({ vh: 100, base: 80, rise: 34, wave: 8, near: 22, far: 10 });

/** Vị trí phần trăm của một điểm trên đường, để đặt cờ bằng HTML. */
export const onRoad = (road: Road, x: number): CSSProperties => ({
  position: "absolute",
  left: `${((x / VW) * 100).toFixed(2)}%`,
  top: `${((road.y(x) / road.vh) * 100).toFixed(2)}%`,
});

export function RoadSvg({ road, dash = "#fff", fill = "#22305A" }: { road: Road; dash?: string; fill?: string }) {
  return (
    <>
      <path className="road-line" d={road.area} fill={fill} />
      <path d={road.mid} fill="none" stroke={dash} strokeWidth="2" strokeDasharray="12 12" vectorEffect="non-scaling-stroke" />
    </>
  );
}

/** Núi, đồi và con đường lớn (300 đơn vị cao). */
export function HeroScene() {
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${VW} 300`} preserveAspectRatio="none" style={sx("position:absolute;inset:0;width:100%;height:100%;display:block")}>
      <path d="M0 140 L160 50 L280 110 L430 20 L600 120 L760 40 L930 130 L1090 60 L1260 120 L1440 50 V300 H0Z" fill="#E8603A" opacity=".75" />
      <path d="M0 190 L200 110 L380 175 L560 100 L760 180 L980 110 L1200 170 L1440 110 V300 H0Z" fill="#C94A2B" opacity=".85" />
      <path d="M0 230 C240 190 420 215 640 180 C860 150 1080 150 1440 110 V300 H0Z" fill="#00A896" />
      <path d="M0 270 C300 245 520 250 760 225 C1000 200 1200 190 1440 170 V300 H0Z" fill="#008F80" />
      <RoadSvg road={HERO_ROAD} />
    </svg>
  );
}

/** Dải đồi thấp có đường chạy, đặt ở chân các dải tiêu đề. */
export function StripScene() {
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${VW} 100`} preserveAspectRatio="none" style={sx("position:absolute;inset:0;width:100%;height:100%;display:block")}>
      <path d="M0 52 L140 22 L260 46 L420 10 L600 50 L780 18 L960 52 L1120 20 L1300 46 L1440 16 V100 H0Z" fill="#C94A2B" opacity=".55" />
      <path d="M0 70 C240 50 420 62 640 52 C860 42 1080 44 1440 30 V100 H0Z" fill="#00A896" />
      <path d="M0 92 C300 80 520 82 760 72 C1000 62 1200 60 1440 52 V100 H0Z" fill="#008F80" />
      <RoadSvg road={STRIP_ROAD} />
    </svg>
  );
}

/**
 * Dải tiêu đề màu trời cho các trang trong: nội dung (tiêu đề, đường dẫn, ô tìm)
 * ở trên, dải đồi và con đường ở chân.
 */
export function PageBand({ children, inner = "max-width:1320px" }: { children: ReactNode; inner?: string }) {
  return (
    <section className="page-band" style={sx(`position:relative;background:${SKY};color:#0F1A36`)}>
      <div style={sx(`position:relative;z-index:1;${inner};margin:0 auto;padding:28px clamp(16px,3vw,48px) 4px`)}>{children}</div>
      <div style={sx("position:relative;height:64px")}><StripScene /></div>
    </section>
  );
}
