import { coverUrl } from "./cover";

export type CardData = {
  race: string; place: string | null; date: string; dist: string; bib: string; name: string;
  /** Các ô số: [nhãn, giá trị]. Ô đầu tiên vẽ lớn nhất. */
  stats: [string, string][];
  scan: string; verify: string;
};

const W = 1080, H = 1350;
const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, fail) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => fail(new Error("cover"));
    i.src = src;
  });

/** Vẽ thẻ thành tích 1080 x 1350 (khổ ảnh dọc của Facebook, Instagram). `qr` là canvas mã QR trỏ về trang kết quả. */
export async function drawCard(canvas: HTMLCanvasElement, qr: HTMLCanvasElement, d: CardData) {
  const root = getComputedStyle(document.documentElement);
  const display = root.getPropertyValue("--font-display") || "sans-serif";
  const body = root.getPropertyValue("--font-body") || "sans-serif";
  const heavy = (px: number, italic = false) => `${italic ? "italic " : ""}800 ${px}px ${display}`;
  const text = (px: number, w = 600) => `${w} ${px}px ${body}`;
  // Phông dự phòng của next/font trỏ tới Arial trong máy; máy không có Arial (Android, Linux) thì load() báo lỗi dù phông chính đã tải xong.
  await Promise.all([[heavy(80), "Ệ1"], [heavy(40, true), "A"], [text(30), "Ệ1"]].map(([f, s]) => document.fonts.load(f, s).catch(() => [])));
  const cover = await load(coverUrl(d.race, d.place));

  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;
  /** Ghi một dòng, thu nhỏ chữ tới khi vừa bề rộng. */
  const fit = (s: string, x: number, y: number, max: number, px: number, font: (n: number) => string) => {
    let n = px;
    do c.font = font(n);
    while (c.measureText(s).width > max && (n -= 2) > 20);
    c.fillText(s, x, y);
  };
  c.textBaseline = "alphabetic";
  // Tranh bìa 1200 x 630 phủ phần trên thẻ, từ dưới dải tên tới mép ô thành tích, cắt đều hai bên.
  const sw = (630 * W) / (812 - 96);
  c.drawImage(cover, (1200 - sw) / 2, 0, sw, 630, 0, 96, W, 812 - 96);

  // Biển tên giải
  c.fillStyle = "#0F1A36";
  c.fillRect(0, 0, W, 96);
  c.fillStyle = "#FF5A1F";
  c.fillRect(56, 30, 18, 38);
  c.fillStyle = "#fff";
  c.font = heavy(44, true);
  c.fillText("SPRINTHUB", 92, 65);
  c.textAlign = "right";
  c.font = text(28);
  c.fillText(d.date, W - 56, 62);
  c.textAlign = "left";

  // Số áo
  c.fillStyle = "#0F1A36";
  c.fillRect(50, 450, W - 100, 334);
  c.fillStyle = "#fff";
  c.fillRect(56, 456, W - 112, 322);
  c.fillStyle = "#FF5A1F";
  c.fillRect(56, 456, W - 112, 78);
  c.fillStyle = "#0F1A36";
  fit(d.race.toLocaleUpperCase("vi"), 84, 511, W - 340, 46, heavy);
  c.textAlign = "right";
  c.font = heavy(46);
  c.fillText(d.dist, W - 84, 511);
  c.textAlign = "center";
  c.font = heavy(158);
  c.fillText(d.bib, W / 2, 676);
  fit(d.name.toLocaleUpperCase("vi"), W / 2, 748, W - 180, 54, heavy);
  c.textAlign = "left";

  // Thành tích
  c.fillStyle = "#0F1A36";
  c.fillRect(0, 784 + 28, W, H - 812);
  const [main, ...rest] = d.stats;
  c.fillStyle = "#C3CDE0";
  c.font = text(30);
  c.fillText(main[0], 56, 884);
  c.fillStyle = "#fff";
  c.font = heavy(190);
  c.fillText(main[1], 50, 1046);
  const col = (W - 112) / Math.max(rest.length, 1);
  rest.forEach(([label, value], i) => {
    const x = 56 + i * col;
    c.fillStyle = "#FF5A1F";
    c.fillRect(x, 1086, col - 24, 5);
    c.fillStyle = "#C3CDE0";
    fit(label, x, 1130, col - 24, 26, text);
    c.fillStyle = "#fff";
    fit(value, x, 1188, col - 24, 56, heavy);
  });

  // Mã QR để người khác tự kiểm tra
  c.fillStyle = "#fff";
  c.fillRect(W - 56 - 236, 826, 236, 236);
  c.imageSmoothingEnabled = false;
  c.drawImage(qr, W - 56 - 222, 840, 208, 208);
  c.imageSmoothingEnabled = true;
  c.fillStyle = "#fff";
  c.font = text(30, 700);
  c.fillText(d.scan, 56, 1262);
  c.fillStyle = "#C3CDE0";
  c.font = text(24, 500);
  c.fillText(d.verify, 56, 1298);
  for (let i = 0; i < W / 12; i++) for (let j = 0; j < 2; j++) {
    c.fillStyle = (i + j) % 2 ? "#fff" : "#0F1A36";
    c.fillRect(i * 12, H - 24 + j * 12, 12, 12);
  }
}
