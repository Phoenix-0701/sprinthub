import test from "node:test";
import assert from "node:assert/strict";
import { mergeRoads, placeOf, roadOf } from "../lib/streets.ts";

const at = (road, name) => ({ name, address: { road, city: "Đà Nẵng" } });

test("tên đường viết thống nhất, gộp đoạn liền nhau", () => {
  assert.equal(roadOf(at("Đường Võ Nguyên Giáp")), "Võ Nguyên Giáp");
  assert.equal(roadOf(at("Đường số 5")), "Đường số 5");
  assert.equal(roadOf({}), "");
  const rows = ["Đường Võ Nguyên Giáp", "Võ Nguyên Giáp", "", "Cầu Rồng"].map((r, km) => ({ name: roadOf(at(r)), km }));
  assert.deepEqual(mergeRoads(rows), [{ name: "Võ Nguyên Giáp", km: 0 }, { name: "Cầu Rồng", km: 3 }]);
});

test("địa điểm giữ nguyên tên đường đầy đủ", () => {
  assert.equal(placeOf(at("Đường 2 Tháng 9", "Công viên APEC")), "Công viên APEC, Đường 2 Tháng 9, Đà Nẵng");
});
