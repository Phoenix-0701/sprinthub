/**
 * Đặt các mốc trên trục ngang: theo tỉ lệ thời gian, rồi giãn cho mỗi hai mốc cách nhau ít nhất `gap`
 * (cùng đơn vị %, giữ thứ tự, không vượt [lo, hi]). Dùng cho lịch trình giải để thẻ ngày không chồng nhau.
 */
export function spread(times: number[], gap: number, lo = 8, hi = 92): number[] {
  const n = times.length;
  if (!n) return [];
  const t0 = Math.min(...times), t1 = Math.max(...times);
  const raw = times.map((t) => (t1 === t0 ? (n === 1 ? 50 : lo) : lo + ((t - t0) / (t1 - t0)) * (hi - lo)));
  if (n === 1) return raw;
  // Không đủ chỗ cho khoảng tối thiểu: chia đều.
  if ((n - 1) * gap > hi - lo) return raw.map((_, i) => lo + (i * (hi - lo)) / (n - 1));
  const x = [...raw];
  for (let i = 1; i < n; i++) x[i] = Math.max(x[i], x[i - 1] + gap);
  if (x[n - 1] > hi) {
    x[n - 1] = hi;
    for (let i = n - 2; i >= 0; i--) x[i] = Math.min(x[i], x[i + 1] - gap);
  }
  return x;
}

/** Đổi một vị trí theo tỉ lệ gốc sang trục đã giãn, nội suy tuyến tính giữa các mốc (dùng cho vạch "hôm nay"). */
export function warp(v: number, raw: number[], adj: number[]): number {
  if (!raw.length) return v;
  if (v <= raw[0]) return adj[0] - (raw[0] - v);
  for (let i = 1; i < raw.length; i++) {
    if (v <= raw[i]) {
      const k = raw[i] === raw[i - 1] ? 0 : (v - raw[i - 1]) / (raw[i] - raw[i - 1]);
      return adj[i - 1] + k * (adj[i] - adj[i - 1]);
    }
  }
  return adj[adj.length - 1] + (v - raw[raw.length - 1]);
}

/**
 * Tầng của từng lá cờ (0 thấp nhất, tối đa 2) để nhãn của hai giải gần ngày không đè nhau.
 * `x` và bề rộng nhãn `w` tính theo VW, đã xếp theo ngày.
 */
export function flagLanes(flags: { x: number; w: number }[]) {
  const right: number[] = [];
  return flags.map(({ x, w }) => {
    let lane = [0, 1, 2].find((l) => (right[l] ?? -Infinity) <= x - w / 2);
    lane ??= [0, 1, 2].reduce((a, b) => (right[b] < right[a] ? b : a));
    right[lane] = x + w / 2;
    return lane;
  });
}
