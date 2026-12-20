"use client";

import Link from "next/link";
import { setLang, useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

/** Logo duy nhất của Sprinthub: sọc chéo cam và chữ nghiêng đậm. Dùng ở mọi header. */
export function Logo({ size = 24 }: { size?: number }) {
  const w = Math.round(size * 0.6);
  return (
    <Link href="/" aria-label="Sprinthub" style={sx("display:inline-flex;align-items:center;gap:8px;min-height:44px;color:#fff;text-decoration:none;flex:none")}>
      <span aria-hidden="true" style={sx(`width:${w}px;height:${Math.round(size * 0.95)}px;background:repeating-linear-gradient(-45deg,#FF5A1F 0 3px,transparent 3px 6px)`)} />
      <span style={sx(`font-family:var(--font-display),sans-serif;font-style:italic;font-weight:800;font-size:${size}px;letter-spacing:.01em;text-transform:uppercase;white-space:nowrap;line-height:1`)}>Sprinthub</span>
    </Link>
  );
}

/** Nút chuyển VI/EN, dùng trên nền navy. */
export function LangSwitch() {
  const { lang, t } = useT();
  return (
    <div role="group" aria-label={t("Ngôn ngữ")} style={sx("display:inline-flex;flex:none;border:1px solid #6E7C9A")}>
      {(["vi", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={lang === l}
          onClick={() => lang !== l && setLang(l)}
          style={sx(`min-width:36px;min-height:32px;padding:0 6px;background:${lang === l ? "#FF5A1F" : "transparent"};color:${lang === l ? "#0F1A36" : "#fff"};border:none;font-size:12px;font-weight:800;cursor:pointer`)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
