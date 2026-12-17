import type { CSSProperties } from "react";

/**
 * Chuyển chuỗi CSS inline (chép từ bản thiết kế Artifact) thành object style
 * của React. Giữ được nguyên văn style của thiết kế, dễ đối chiếu.
 *   <div style={sx("display:flex;gap:8px")} />
 */
const cache = new Map<string, CSSProperties>();

export function sx(css: string): CSSProperties {
  const hit = cache.get(css);
  if (hit) return hit;
  const out: Record<string, string> = {};
  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === ";" && depth === 0) {
      parts.push(css.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(css.slice(start));
  for (const part of parts) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key || !value) continue;
    const prop = key.startsWith("--")
      ? key
      : key.replace(/^-ms-/, "ms-").replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    out[prop] = value;
  }
  theme(out);
  if (cache.size > 2000) cache.clear();
  cache.set(css, out as CSSProperties);
  return out as CSSProperties;
}

/**
 * Lớp nhận diện "Biển báo đường đua" áp lên style của thiết kế gốc, để mọi màn
 * đổi cùng lúc mà không phải sửa từng dòng:
 *  - góc vuông như biển báo (trừ hình tròn);
 *  - chữ đậm 800+ (tiêu đề, nút, số lớn) dùng Barlow Condensed và to hơn một chút
 *    vì chữ hẹp trông nhỏ hơn cùng cỡ;
 *  - nút cam và nút navy viết hoa, giãn chữ nhẹ.
 * Muốn bỏ một quy tắc, sửa ở đây.
 */
const ORANGE = /^#ff5a1f$/i;
const NAVY = /^#0f1a36$/i;
function theme(s: Record<string, string>) {
  // "font: inherit" trộn với fontFamily/fontSize bị React cảnh báo khi đổi style; tách thành thuộc tính riêng.
  if (s.font === "inherit") {
    delete s.font;
    for (const k of ["fontFamily", "fontSize", "fontStyle", "lineHeight"]) if (!s[k]) s[k] = "inherit";
    if (!s.fontWeight) s.fontWeight = "inherit";
  }
  if (s.borderRadius && !s.borderRadius.includes("50%")) s.borderRadius = "0";
  if (s.background && /^#f8fafc$/i.test(s.background)) s.background = "#FFFFFF";
  const w = Number(s.fontWeight ?? 0);
  if (w >= 800 && (!s.fontFamily || s.fontFamily === "inherit")) {
    s.fontFamily = "var(--font-display), 'Barlow Condensed', system-ui, sans-serif";
    const px = /^(\d+(?:\.\d+)?)px$/.exec(s.fontSize ?? "");
    if (px && Number(px[1]) >= 16) s.fontSize = `${Math.round(Number(px[1]) * 1.18)}px`;
    else if (!s.fontSize || s.fontSize === "inherit") s.fontSize = "1.12em";
  }
  const bg = s.background ?? s.backgroundColor ?? "";
  const isButton = !!(s.minHeight || s.height) && (s.cursor === "pointer" || s.textDecoration === "none" || s.display?.includes("flex"));
  if (isButton && (ORANGE.test(bg) || (NAVY.test(bg) && /^#fff/i.test(s.color ?? ""))) && w >= 700) {
    s.textTransform = "uppercase";
    s.letterSpacing = "0.04em";
    if (!s.fontFamily || s.fontFamily === "inherit") s.fontFamily = "var(--font-display), 'Barlow Condensed', system-ui, sans-serif";
    if (!s.fontSize || s.fontSize === "inherit" || /^1[45]px$/.test(s.fontSize)) s.fontSize = "16px";
  }
}

/** Ghép nhiều khối kiểu: chuỗi CSS hoặc đối tượng đã dựng sẵn. */
export function mx(...parts: (string | CSSProperties | false | undefined)[]): CSSProperties {
  return Object.assign({}, ...parts.map((p) => (typeof p === "string" ? sx(p) : p || {})));
}
