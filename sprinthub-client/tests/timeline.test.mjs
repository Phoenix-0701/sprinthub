import test from "node:test";
import assert from "node:assert/strict";
import { flagLanes, spread, warp } from "../lib/timeline.ts";

const day = 864e5;
const gaps = (xs) => xs.slice(1).map((x, i) => +(x - xs[i]).toFixed(6));

test("spread: mốc xa nhau giữ đúng tỉ lệ", () => {
  assert.deepEqual(spread([0, 10 * day, 20 * day], 20), [8, 50, 92]);
});

test("spread: hai mốc cách 1 ngày được giãn đủ khoảng, vẫn trong biên", () => {
  const xs = spread([0, 7 * day, 8 * day], 22);
  assert.ok(gaps(xs).every((g) => g >= 22), JSON.stringify(xs));
  assert.equal(xs[2], 92);
  assert.ok(xs[0] >= 8);
});

test("spread: các mốc cùng ngày vẫn tách ra, giữ thứ tự", () => {
  const xs = spread([5 * day, 5 * day, 5 * day], 22);
  assert.ok(gaps(xs).every((g) => g >= 22), JSON.stringify(xs));
});

test("spread: không đủ chỗ thì chia đều", () => {
  assert.deepEqual(spread([0, 1, 2, 3, 4], 30, 0, 100), [0, 25, 50, 75, 100]);
});

test("spread: một mốc đặt giữa", () => {
  assert.deepEqual(spread([123], 20), [50]);
});

test("warp: nội suy giữa các mốc đã giãn", () => {
  const raw = [8, 80, 92], adj = [8, 70, 92];
  assert.equal(warp(8, raw, adj), 8);
  assert.equal(warp(86, raw, adj), 81);
  assert.equal(warp(44, raw, adj), 39);
});

test("cờ trang chủ: hai giải gần ngày lên tầng khác nhau, xa nhau thì về tầng thấp", () => {
  const w = 160;
  assert.deepEqual(flagLanes([{ x: 100, w }, { x: 500, w }, { x: 560, w }, { x: 900, w }]), [0, 0, 1, 0]);
  assert.deepEqual(flagLanes([{ x: 100, w }, { x: 120, w }, { x: 140, w }, { x: 160, w }]), [0, 1, 2, 0]);
});
