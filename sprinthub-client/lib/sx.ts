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
  if (cache.size > 2000) cache.clear();
  cache.set(css, out as CSSProperties);
  return out as CSSProperties;
}
