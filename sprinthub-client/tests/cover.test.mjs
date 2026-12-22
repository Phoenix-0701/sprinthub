import test from "node:test";
import assert from "node:assert/strict";
import { coverSvg, sceneOf } from "../lib/cover.ts";

test("cảnh bìa theo tên và địa điểm", () => {
  assert.equal(sceneOf("Vũng Tàu Đón Nắng 2027", "Quảng trường Tam Thắng, Vũng Tàu, TP. Hồ Chí Minh"), "sea");
  assert.equal(sceneOf("Hồ Tây Sớm Mai 2027", "Tây Hồ, Hà Nội"), "city");
  assert.equal(sceneOf("Rừng Thông Đà Lạt 2027", "Đà Lạt, Lâm Đồng"), "hills");
  assert.equal(sceneOf("Miệt Vườn Cần Thơ 2027", "Ninh Kiều, Cần Thơ"), "river");
  assert.equal(sceneOf("Giải Sài Gòn", "Quận 1, TP. Hồ Chí Minh"), "city");
  assert.equal(sceneOf("Giải mùa xuân", null), "city");
});

test("cùng tên thì cùng ảnh, khác tên thì khác ảnh", () => {
  assert.equal(coverSvg("A", "Đà Lạt"), coverSvg("A", "Đà Lạt"));
  assert.notEqual(coverSvg("A", "Đà Lạt"), coverSvg("B", "Đà Lạt"));
  assert.doesNotMatch(coverSvg("A", null), /NaN|undefined/);
});
