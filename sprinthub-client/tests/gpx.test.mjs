import test from "node:test";
import assert from "node:assert/strict";
import { elevation, gpxFromDataUrl, gpxSource, gpxTrack, pointAt, stationAt, trackUntil } from "../lib/gpx.ts";

// 0,01 độ vĩ khoảng 1,112 km.
const line = (eles) => `<gpx><trk><trkseg>${eles.map((e, i) => (e === null ? `<trkpt lat="${10 + i * 0.01}" lon="106"/>` : `<trkpt lat="${10 + i * 0.01}" lon="106"><ele>${e}</ele><time>x</time></trkpt>`)).join("")}</trkseg></trk></gpx>`;

test("đọc điểm GPX có và không có độ cao", () => {
  const t = gpxTrack(line([5, null, 9]));
  assert.deepEqual(t.pts.map((p) => p.ele), [5, null, 9]);
  assert.ok(Math.abs(t.acc[2] - 2.224) < 0.01);
  assert.equal(gpxTrack(`<rte><rtept lon='106' lat='10'></rtept></rte>`).pts.length, 1);
});

test("vị trí theo km công bố, kẹp trong tuyến", () => {
  const t = gpxTrack(line([0, 10, 20]));
  assert.ok(Math.abs(pointAt(t, 5, 10).lat - 10.01) < 1e-6);
  assert.equal(pointAt(t, 99, 10).lat, 10.02);
  assert.equal(pointAt(t, -1, 10).lat, 10);
  assert.deepEqual(stationAt(t, 2.5, 10), { viDo: 10.005, kinhDo: 106 });
  assert.equal(pointAt({ pts: [], acc: [0] }, 1, 1), null);
});

test("phần đã chạy kết thúc đúng tại vị trí hiện tại", () => {
  const t = gpxTrack(line([0, 10, 20]));
  assert.deepEqual(trackUntil(t, 0, 10), []);
  assert.equal(trackUntil(t, 7.5, 10).length, 3);
  assert.ok(Math.abs(trackUntil(t, 7.5, 10).at(-1).lat - 10.015) < 1e-6);
});

test("tổng leo bỏ qua nhiễu dưới 3 m, thiếu độ cao thì không vẽ", () => {
  assert.equal(elevation(gpxTrack(line([100, 101, 100, 102, 100])), 4).gain, 0);
  const e = elevation(gpxTrack(line([100, 110, 90, 120])), 3);
  assert.equal(e.gain, 40);
  assert.deepEqual([e.min, e.max, e.pts.length], [90, 120, 161]);
  assert.equal(elevation(gpxTrack(line([1, null])), 1), null);
});

test("nguồn dữ liệu lấy từ metadata, không lấy mô tả của tuyến", () => {
  assert.equal(gpxSource("<gpx><metadata><desc>© OSM &amp; Open-Meteo</desc></metadata></gpx>"), "© OSM & Open-Meteo");
  assert.equal(gpxSource("<gpx><trk><desc>x</desc></trk></gpx>"), "");
});

test("đọc data URL, chuỗi hỏng thì trả rỗng", () => {
  assert.equal(gpxFromDataUrl(`data:application/gpx+xml;base64,${Buffer.from("<gpx>đ</gpx>").toString("base64")}`), "<gpx>đ</gpx>");
  assert.equal(gpxFromDataUrl("demo://x"), "");
  assert.equal(gpxFromDataUrl("data:x;base64,***"), "");
});
