import test from "node:test";
import assert from "node:assert/strict";
import { icsFile } from "../lib/ics.ts";

test("tệp lịch đúng giờ UTC, thoát ký tự và gập dòng 75 byte", () => {
  const s = icsFile({ id: "g1", title: "Hồ Tây, Sớm Mai; 2027", start: "2027-01-23T23:00:00.000Z", end: "2027-01-24T02:00:00Z", place: "Hà Nội", note: "Dòng một\n" + "đường chạy ven hồ ".repeat(10), url: "https://x.vn/giai/g1", now: 0 });
  assert.match(s, /DTSTART:20270123T230000Z\r\nDTEND:20270124T020000Z/);
  assert.match(s, /DTSTAMP:19700101T000000Z/);
  assert.ok(s.includes("SUMMARY:Hồ Tây\\, Sớm Mai\\; 2027"));
  for (const l of s.split("\r\n")) assert.ok(Buffer.byteLength(l) <= 75, l);
  assert.ok(s.replace(/\r\n /g, "").includes("Dòng một\\nđường chạy ven hồ đường"));
});
