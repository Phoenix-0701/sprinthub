import test from "node:test";
import assert from "node:assert/strict";
import { freeGpx, parseVia, readRoute, viaText, writeRoute } from "../lib/route-info.ts";
import { gpxSource, gpxTrack } from "../lib/gpx.ts";

const GPX = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><metadata><desc>© OSM</desc></metadata><trk><trkseg><trkpt lat="10" lon="106"/><trkpt lat="10.1" lon="106"/></trkseg></trk></gpx>`;
const INFO = { mode: "course", start: "Công viên Tao Đàn & bãi xe <A>", via: [{ name: "Điện Biên Phủ", km: 0 }, { name: "Giá $1 $&", km: null }], finish: 'Tòa nhà "XYZ"', note: "" };

test("ghi rồi đọc lại mô tả tuyến, giữ nguyên tuyến và nguồn dữ liệu", () => {
  const out = writeRoute(GPX, INFO);
  assert.deepEqual(readRoute(out), INFO);
  assert.equal(gpxTrack(out).pts.length, 2);
  assert.equal(gpxSource(out), "© OSM");
  assert.equal(readRoute(GPX), null);
});

test("ghi đè bản cũ, không nhân đôi", () => {
  const twice = writeRoute(writeRoute(GPX, INFO), { ...INFO, start: "Khác" });
  assert.equal(twice.match(/<sh:route/g).length, 1);
  assert.equal(readRoute(twice).start, "Khác");
});

test("tệp không có metadata, có metadata rỗng hoặc đã có extensions khác", () => {
  for (const g of [GPX.replace(/<metadata>.*<\/metadata>/, ""), GPX.replace(/<metadata>.*<\/metadata>/, "<metadata/>"), GPX.replace("</metadata>", "<extensions><x>1</x></extensions></metadata>")]) {
    assert.deepEqual(readRoute(writeRoute(g, INFO)), INFO);
    assert.equal(writeRoute(g, INFO).match(/<metadata/g).length, 1);
  }
});

test("chạy tự do: GPX hai điểm và ghi chú", () => {
  const out = writeRoute(freeGpx({ lat: 10.5, lon: 106.5 }), { mode: "free", start: "Bất kỳ", via: [], finish: "", note: "Chạy trong 24 giờ" });
  assert.equal(readRoute(out).mode, "free");
  assert.equal(readRoute(out).note, "Chạy trong 24 giờ");
  assert.equal(gpxTrack(out).pts.length, 2);
});

test("đọc danh sách đường người dùng gõ", () => {
  const via = parseVia("Điện Biên Phủ\n2,5 km: Cách Mạng Tháng Tám\n 5 km Võ Văn Tần \n\n3 Tháng 2 -> Lê Lợi");
  assert.deepEqual(via, [
    { km: null, name: "Điện Biên Phủ" }, { km: 2.5, name: "Cách Mạng Tháng Tám" }, { km: 5, name: "Võ Văn Tần" }, { km: null, name: "3 Tháng 2" }, { km: null, name: "Lê Lợi" },
  ]);
  assert.deepEqual(parseVia(viaText(via)), via);
});
