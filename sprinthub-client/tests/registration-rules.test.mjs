import test from "node:test";
import assert from "node:assert/strict";
import { ageOn, matchesRegistration, receiptError, resumeLink } from "../lib/registration-rules.ts";

const id = "12345678-4321-4234-9432-123456789abc";
const order = { maDangKy: id, maGiai: "raceA", maCuLy: "d1" };
const race = { maGiai: "raceA", cuLy: [{ maCuLy: "d1", huyLuc: null }] };
const link = (s) => resumeLink(new URLSearchParams(s));

test("Chỉ bắt đầu đơn mới khi không có don", () => {
  assert.equal(link("culy=d1").kind, "new");
  for (const value of ["don=", "don=x", "don=../orders", `don=${id}&don=${id}`, `don=${id}&culy=`, `don=${id}&culy=d1&culy=d2`])
    assert.equal(link(value).kind, "invalid");
});

test("QR luôn thuộc đúng đơn, giải và cự ly chưa hủy", () => {
  const l = link(`don=${id}`);
  assert.equal(matchesRegistration(l, race, order), true);
  assert.equal(matchesRegistration(link(`don=${id}&culy=d1`), race, order), true);
  assert.equal(matchesRegistration(link(`don=${id}&culy=d2`), race, order), false);
  assert.equal(matchesRegistration(l, race), false);
  for (const patch of [{ maGiai: "raceB" }, { maCuLy: "d2" }, { maDangKy: "other" }])
    assert.equal(matchesRegistration(l, race, { ...order, ...patch }), false);
  assert.equal(matchesRegistration(l, { ...race, cuLy: [{ maCuLy: "d1", huyLuc: "2026-01-20" }] }, order), false);
});

test("Tuổi và ranh giới nhóm tuổi tính theo ngày ở Việt Nam", () => {
  for (const hour of ["00", "05", "07", "08"]) {
    const at = `2027-01-02T${hour}:00:00+07:00`;
    assert.equal(ageOn("2009-01-02", at), 18);
    assert.equal(ageOn("2009-01-03", at), 17);
    assert.equal(ageOn("1997-01-02", at), 30);
    assert.equal(ageOn("1997-01-03", at), 29);
  }
  assert.equal(ageOn("2009-01-02", "2027-01-01T16:59:59Z"), 17);
  assert.equal(ageOn("2009-01-02", "2027-01-01T17:00:00Z"), 18);
  assert.equal(ageOn(null, "2027-01-01"), null);
});

test("Biên lai JPEG, PNG, WebP khớp đuôi tệp, có dữ liệu và không vượt 5 MiB", () => {
  const size = 5 * 1024 * 1024;
  for (const [name, type] of [["a.jpg", "image/jpeg"], ["a.JPEG", "image/jpeg"], ["a.png", "image/png"], ["a.webp", "image/webp"]]) {
    assert.equal(receiptError({ name, type, size }), null);
    assert.equal(receiptError({ name, type, size: size + 1 }), "size");
    assert.equal(receiptError({ name, type, size: 0 }), "format");
  }
  for (const [name, type] of [["a.pdf", "application/pdf"], ["a.pdf", "image/png"], ["a.png", "application/pdf"]])
    assert.equal(receiptError({ name, type, size }), "format");
});
