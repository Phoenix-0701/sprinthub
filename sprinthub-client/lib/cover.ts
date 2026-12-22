/**
 * Ảnh bìa tự vẽ cho từng giải, khi hệ thống chưa có chỗ lưu ảnh do ban tổ chức tải lên.
 * Cảnh chọn theo tên và địa điểm (biển, núi, sông nước, phố hồ); hình dáng núi, nhà, mặt trời
 * sinh từ tên giải nên mỗi giải một khác nhưng luôn giống nhau ở mọi nơi hiển thị.
 * Trả về SVG dạng chuỗi để dùng chung cho trang web và ảnh chia sẻ (opengraph-image).
 */
export type Scene = "sea" | "hills" | "river" | "city";

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

// Xếp theo mức đặc trưng: "Bãi Sau, TP. Hồ Chí Minh" là biển, không phải hồ.
const RULES: [Scene, RegExp][] = [
  ["sea", /\b(bien|bai|vung tau|nha trang|ha long|phu quoc|quy nhon|mui ne|phan thiet|dao|beach|coast|cat ba|ly son|cua lo|sam son)\b/],
  ["hills", /\b(nui|rung|thong|doi|da lat|sa pa|sapa|cao nguyen|trail|moc chau|ha giang|deo|tam dao|mountain|forest)\b/],
  ["river", /\b(song|can tho|miet vuon|mekong|ben tre|dong bang|kenh|an giang|dong thap|vinh long|river|delta)\b/],
];

export function sceneOf(name: string, place: string | null): Scene {
  const where = plain(place ?? "").replace(/ho chi minh/g, "");
  for (const text of [plain(name), where]) for (const [scene, re] of RULES) if (re.test(text)) return scene;
  return "city";
}

/** Bộ sinh số giả ngẫu nhiên cố định theo chuỗi (FNV-1a rồi mulberry32). */
function seeded(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 1200, H = 630;
const f = (n: number) => n.toFixed(1);

/** Dãy đỉnh núi nhọn từ trái sang phải. */
function ridge(r: () => number, base: number, height: number, step: number, fill: string) {
  let d = `M0 ${H}V${f(base)}`;
  for (let x = 0, up = true; x < W + step; x += step * (0.7 + r() * 0.6), up = !up) d += `L${f(x)} ${f(base - (up ? height * (0.6 + r() * 0.4) : height * r() * 0.3))}`;
  return `<path d="${d}L${W} ${H}Z" fill="${fill}"/>`;
}
/** Đồi thoải. */
function hill(r: () => number, y: number, amp: number, fill: string) {
  const a = y - amp * r(), b = y + amp * (r() - 0.5), c = y - amp * r();
  return `<path d="M0 ${f(y)}C240 ${f(a)} 460 ${f(b)} 640 ${f(b)}S1000 ${f(c)} ${W} ${f(c)}V${H}H0Z" fill="${fill}"/>`;
}

/** Con đường uốn lượn, gần rộng xa hẹp. */
function road(r: () => number, y0: number, y1: number, near = 92, far = 16) {
  const phase = r() * 1.4, wave = 26 + r() * 18;
  const y = (t: number) => y0 + (y1 - y0) * t - wave * Math.sin(t * 5.6 + phase) * (1 - t * 0.6);
  const w = (t: number) => near + (far - near) * t;
  const ts = Array.from({ length: 41 }, (_, i) => -0.03 + (i * 1.06) / 40);
  const pt = (t: number, k: number) => `${f(t * W)} ${f(y(t) + (k * w(t)) / 2)}`;
  return `<path d="M${ts.map((t) => pt(t, -1)).join("L")}L${[...ts].reverse().map((t) => pt(t, 1)).join("L")}Z" fill="#22305A"/><path d="M${ts.map((t) => pt(t, 0)).join("L")}" fill="none" stroke="#fff" stroke-width="5" stroke-dasharray="26 24"/>`;
}

export function coverSvg(name: string, place: string | null) {
  const r = seeded(name);
  const scene = sceneOf(name, place);
  const sunX = 180 + r() * 840;
  const many = (n: number, draw: (i: number) => string) => Array.from({ length: n }, (_, i) => draw(i)).join("");
  let sky: [string, string], body: string;
  if (scene === "sea") {
    sky = ["#FF7A40", "#FFE1C9"];
    body = `<circle cx="${f(sunX)}" cy="300" r="${f(70 + r() * 34)}" fill="#FFF3E6"/>`
      + ridge(r, 316, 70, 150, "#E8603A")
      + `<path d="M0 312H${W}V${H}H0Z" fill="#00A896"/>`
      + many(9, (i) => `<path d="M${f(r() * W)} ${330 + i * 17}h${f(60 + r() * 200)}" stroke="#BFF0E8" stroke-width="4" opacity=".7"/>`)
      + `<path d="M0 470C300 430 620 520 ${W} 440V${H}H0Z" fill="#FFD9B0"/>` + road(r, 585, 500);
  } else if (scene === "hills") {
    sky = ["#FF8A55", "#FFD9C2"];
    body = `<circle cx="${f(sunX)}" cy="170" r="56" fill="#FFF3E6"/>`
      + ridge(r, 330, 230, 170, "#E8603A") + ridge(r, 400, 190, 130, "#B8432A") + hill(r, 430, 60, "#00A896")
      + many(26, () => { const x = r() * W, s = 34 + r() * 44, y = 430 + r() * 60; return `<path d="M${f(x)} ${f(y - s * 1.7)}l${f(s * 0.42)} ${f(s * 1.7)}h${f(-s * 0.84)}Z" fill="#0B5E57"/>`; })
      + hill(r, 510, 50, "#008F80") + road(r, 600, 440);
  } else if (scene === "river") {
    sky = ["#FF9A66", "#FFECDD"];
    body = `<circle cx="${f(sunX)}" cy="210" r="64" fill="#FFF3E6"/>` + hill(r, 330, 50, "#E58A5E") + hill(r, 370, 40, "#00A896")
      + many(12, () => { const x = r() * W, h = 70 + r() * 70, y = 385 + r() * 14; return `<g transform="translate(${f(x)} ${f(y)})" stroke="#0B5E57" stroke-width="7" fill="none" stroke-linecap="round"><path d="M0 0q${f(6 + r() * 8)} ${f(-h / 2)} 0 ${f(-h)}"/><path d="M0 ${f(-h)}q-26 -16 -44 10M0 ${f(-h)}q26 -16 44 10M0 ${f(-h)}q-14 -30 -34 -22M0 ${f(-h)}q14 -30 34 -22"/></g>`; })
      + `<path d="M0 392C340 372 760 412 ${W} 384V476C800 500 360 452 0 486Z" fill="#8FE0D4"/>`
      + many(6, () => `<path d="M${f(r() * W)} ${f(408 + r() * 50)}h${f(50 + r() * 130)}" stroke="#fff" stroke-width="4" opacity=".8"/>`)
      + hill(r, 500, 30, "#008F80") + road(r, 596, 500);
  } else {
    sky = ["#FF6A30", "#FFC09C"];
    const block = (fill: string, lo: number, hi: number, lit: boolean) => {
      let x = -20, s = "";
      while (x < W) {
        const w = 52 + r() * 70, h = lo + r() * (hi - lo), y = 410 - h;
        s += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h + 20)}" fill="${fill}"/>`;
        if (lit) for (let wy = y + 18; wy < 390; wy += 26) for (let wx = x + 12; wx < x + w - 16; wx += 22) if (r() > 0.55) s += `<rect x="${f(wx)}" y="${f(wy)}" width="9" height="12" fill="#FFD23F"/>`;
        x += w + r() * 10;
      }
      return s;
    };
    body = `<circle cx="${f(sunX)}" cy="190" r="74" fill="#FFE1C9"/>` + block("#D9562F", 130, 290, false) + block("#0F1A36", 60, 200, true)
      + `<path d="M0 410H${W}V${H}H0Z" fill="#00A896"/>` + many(8, (i) => `<path d="M${f(r() * W)} ${424 + i * 9}h${f(50 + r() * 160)}" stroke="#BFF0E8" stroke-width="4" opacity=".6"/>`)
      + hill(r, 505, 30, "#008F80") + road(r, 596, 500);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset=".75" stop-color="${sky[1]}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#s)"/>${body}</svg>`;
}

export const coverUrl = (name: string, place: string | null) => `data:image/svg+xml,${encodeURIComponent(coverSvg(name, place))}`;
