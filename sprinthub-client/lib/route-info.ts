/**
 * Mô tả tuyến của một cự ly: nơi xuất phát, các đường đi qua, đích đến, hoặc luật chạy tự do.
 * Lưu ngay trong tệp GPX (thẻ extensions của metadata, đúng chuẩn GPX 1.1) nên không cần thêm cột
 * hay API: máy chủ giữ nguyên tệp và trả lại qua tepGPX.
 */
export type Via = { name: string; km: number | null };
export type RouteInfo = {
  /** course: chạy theo tuyến cố định. free: đường bất kỳ, chỉ cần đủ số km của cự ly. */
  mode: "course" | "free";
  start: string;
  via: Via[];
  finish: string;
  note: string;
};

export const NO_ROUTE: RouteInfo = { mode: "course", start: "", via: [], finish: "", note: "" };
const NS = "https://sprinthub-vn.vercel.app/gpx/1";

const unescape = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
// XML 1.0 không nhận ký tự điều khiển; máy chủ sẽ từ chối cả tệp nếu còn sót.
const escape = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").trim();

const BLOCK = /<((?:[\w-]+:)?)route\b([^>]*\bmode=["'](?:course|free)["'][^>]*)>([\s\S]*?)<\/\1route>/;

/** null nếu tệp chưa có mô tả tuyến. */
export function readRoute(gpx: string): RouteInfo | null {
  const m = BLOCK.exec(gpx);
  if (!m) return null;
  const [, p, attrs, body] = m;
  const one = (tag: string) => unescape(new RegExp(`<${p}${tag}\\b[^>]*>([\\s\\S]*?)</${p}${tag}>`).exec(body)?.[1] ?? "");
  return {
    mode: /mode=["']free["']/.test(attrs) ? "free" : "course",
    start: one("start"),
    finish: one("finish"),
    note: one("note"),
    via: [...body.matchAll(new RegExp(`<${p}via\\b([^>]*)>([\\s\\S]*?)</${p}via>`, "g"))]
      .map((v) => {
        const km = /km=["']([\d.]+)["']/.exec(v[1])?.[1];
        return { name: unescape(v[2]), km: km === undefined ? null : Number(km) };
      })
      .filter((v) => v.name),
  };
}

/** Ghi mô tả tuyến vào tệp GPX, thay bản cũ nếu có, giữ nguyên phần còn lại. */
export function writeRoute(gpx: string, r: RouteInfo) {
  const block = `<sh:route xmlns:sh="${NS}" mode="${r.mode}"><sh:start>${escape(r.start)}</sh:start>${r.via
    .map((v) => `<sh:via${v.km === null ? "" : ` km="${v.km}"`}>${escape(v.name)}</sh:via>`)
    .join("")}<sh:finish>${escape(r.finish)}</sh:finish>${r.note.trim() ? `<sh:note>${escape(r.note)}</sh:note>` : ""}</sh:route>`;
  // Thay bằng hàm: tên địa điểm có thể chứa ký tự $ mà replace hiểu là mẫu.
  if (BLOCK.test(gpx)) return gpx.replace(BLOCK, () => block);
  const meta = /<metadata\b[^>]*>[\s\S]*?<\/metadata>/.exec(gpx)?.[0];
  if (meta) {
    const next = meta.includes("</extensions>") ? meta.replace("</extensions>", () => `${block}</extensions>`) : meta.replace("</metadata>", () => `<extensions>${block}</extensions></metadata>`);
    return gpx.replace(meta, () => next);
  }
  return gpx.replace(/<metadata\s*\/>/, "").replace(/<gpx\b[^>]*>/, (tag) => `${tag}<metadata><extensions>${block}</extensions></metadata>`);
}

/** GPX tối thiểu cho giải chạy tự do: API-27 đòi hai điểm, ở đây là chỗ xuất phát và chỗ về đích. */
export function freeGpx(at: { lat: number; lon: number }) {
  const p = `<trkpt lat="${at.lat}" lon="${at.lon}"/>`;
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="SprintHub" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${p}${p}</trkseg></trk></gpx>`;
}

/** Danh sách đường mỗi dòng một mục, có thể kèm km ở đầu: "2.5 km: Điện Biên Phủ". */
export function parseVia(text: string): Via[] {
  return text.split(/\r?\n|→|->/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(\d+(?:[.,]\d+)?)\s*km\s*[:\-–]?\s*(.+)$/i.exec(l);
    return m ? { km: Number(m[1].replace(",", ".")), name: m[2].trim() } : { km: null, name: l };
  });
}
export const viaText = (via: Via[]) => via.map((v) => (v.km === null ? v.name : `${v.km} km: ${v.name}`)).join("\n");
