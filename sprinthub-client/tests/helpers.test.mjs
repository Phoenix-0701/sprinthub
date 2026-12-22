// Chạy: npm test (node --test, Node 24 tự bỏ kiểu TypeScript khi import .ts).
import test from "node:test";
import assert from "node:assert/strict";
import { translateMessage, shortenIds } from "../lib/messages.ts";
import { fmtDuration, fmtMinutes, fmtMoney, pace, fmtDate, daysUntil } from "../lib/format.ts";

test("translateMessage: lỗi class-validator hay gặp", () => {
  assert.equal(translateMessage("email must be an email"), "Email không đúng định dạng email.");
  assert.equal(translateMessage("password should not be empty"), "Mật khẩu không được để trống.");
  assert.equal(translateMessage("matKhauMoi must be longer than or equal to 8 characters"), "Mật khẩu mới cần ít nhất 8 ký tự.");
  assert.equal(translateMessage("property foo should not exist"), 'Trường "foo" không được phép gửi.');
  assert.equal(translateMessage("gioiTinh must be one of the following values: MALE, FEMALE"), "Giới tính chỉ nhận một trong các giá trị: MALE, FEMALE.");
  assert.equal(translateMessage("soLuong must not be less than 1"), '"soLuong" không được nhỏ hơn 1.');
});

test("translateMessage: giữ nguyên câu tiếng Việt và câu lạ", () => {
  assert.equal(translateMessage("Email hoặc mật khẩu không đúng."), "Email hoặc mật khẩu không đúng.");
  assert.equal(translateMessage("Something else happened"), "Something else happened");
});

test("shortenIds: rút UUID về 8 ký tự in hoa", () => {
  assert.equal(
    shortenIds("Khiếu nại c4f3c33b-067b-4765-8e8d-0e9f1a444b36 bị từ chối"),
    "Khiếu nại C4F3C33B bị từ chối",
  );
  assert.equal(shortenIds("Không có mã"), "Không có mã");
});

test("format: thời gian, tiền, pace", () => {
  assert.equal(fmtDuration(3725), "01:02:05");
  assert.equal(fmtDuration(null), "–");
  assert.equal(fmtMinutes(225), "3 giờ 45");
  assert.equal(fmtMinutes(45), "45 phút");
  assert.equal(fmtMoney(0), "Miễn phí");
  assert.equal(pace(980, 5), "3:16");
  assert.equal(pace(0, 5), "–");
});

test("format: ngày theo giờ Việt Nam", () => {
  // 17:30 UTC ngày 31/12 là 00:30 ngày 01/01 ở VN.
  assert.equal(fmtDate("2026-12-31T17:30:00Z"), "01.01.2027");
  assert.equal(daysUntil("2027-01-02T00:00:00+07:00", Date.parse("2027-01-01T01:00:00+07:00")), 1);
});

test("transferCode: mã đối soát chuyển khoản", async () => {
  const { transferCode } = await import("../lib/format.ts");
  assert.equal(transferCode("b86cdea1-181d-41ac-a07d-0d83454ded4f", "5K", "QA Runner Một"), "B86CDEA1-5K-QARUNNERMOT");
  assert.equal(transferCode("f765ae28-d193", "21K", "Đặng Thị Ánh Tuyết"), "F765AE28-21K-GTHIANHTUYET");
  assert.equal(transferCode("abcdef12-3456", undefined, ""), "ABCDEF12");
});

test("fmtMoney/fmtNumber: định dạng theo ngôn ngữ", async () => {
  const { fmtMoney, fmtNumber, fmtKm } = await import("../lib/format.ts");
  try {
    globalThis.__lang = "vi";
    assert.equal(fmtMoney(100000), "100.000 đ");
    assert.equal(fmtNumber(1200), "1.200");
    assert.equal(fmtKm(2.5), "2,5 km");
    globalThis.__lang = "en";
    assert.equal(fmtMoney(100000), "100,000 VND");
    assert.equal(fmtMoney("1800000"), "1,800,000 VND");
    assert.equal(fmtNumber(1200), "1,200");
    assert.equal(fmtKm(2.5), "2.5 km");
    assert.equal(fmtMoney(0), "Miễn phí"); // stub tr() không dịch; bản EN dịch qua từ điển
  } finally {
    delete globalThis.__lang;
  }
});
