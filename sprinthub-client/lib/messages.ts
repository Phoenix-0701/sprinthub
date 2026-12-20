/** Chuyển văn bản từ máy chủ sang dạng người dùng đọc được. Không phụ thuộc React để test bằng node --test. */

/** Tên trường hay gặp trong lỗi class-validator của back-end. */
const FIELD: Record<string, string> = {
  email: "Email",
  password: "Mật khẩu",
  matKhau: "Mật khẩu",
  matKhauMoi: "Mật khẩu mới",
  matKhauCu: "Mật khẩu cũ",
  newPassword: "Mật khẩu mới",
  currentPassword: "Mật khẩu hiện tại",
  oldPassword: "Mật khẩu cũ",
  fullName: "Họ tên",
  hoTen: "Họ tên",
  phone: "Số điện thoại",
  sdt: "Số điện thoại",
  confirmPassword: "Xác nhận mật khẩu",
  soDienThoai: "Số điện thoại",
  dateOfBirth: "Ngày sinh",
  ngaySinh: "Ngày sinh",
  gender: "Giới tính",
  gioiTinh: "Giới tính",
  token: "Mã xác thực",
  tenGiai: "Tên giải",
  diaDiem: "Địa điểm",
  soBib: "Số BIB",
};

const field = (f: string) => FIELD[f] ?? `"${f}"`;

/** [mẫu tiếng Anh, hàm dịch]. Mẫu đầu tiên khớp sẽ được dùng. */
const RULES: [RegExp, (f: string, a?: string) => string][] = [
  [/^property (\S+) should not exist$/, (f) => `Trường ${field(f)} không được phép gửi.`],
  [/^(\S+) must be an email$/, (f) => `${field(f)} không đúng định dạng email.`],
  [/^(\S+) should not be empty$/, (f) => `${field(f)} không được để trống.`],
  [/^(\S+) must be a string$/, (f) => `${field(f)} phải là chuỗi ký tự.`],
  [/^(\S+) must be longer than or equal to (\d+) characters$/, (f, n) => `${field(f)} cần ít nhất ${n} ký tự.`],
  [/^(\S+) must be shorter than or equal to (\d+) characters$/, (f, n) => `${field(f)} tối đa ${n} ký tự.`],
  [/^(\S+) must be a UUID$/, (f) => `${field(f)} không phải mã hợp lệ.`],
  [/^(\S+) must be one of the following values: (.*)$/, (f, v) => `${field(f)} chỉ nhận một trong các giá trị: ${v}.`],
  [/^(\S+) must be an integer number$/, (f) => `${field(f)} phải là số nguyên.`],
  [/^(\S+) must be a number conforming to the specified constraints$/, (f) => `${field(f)} phải là số.`],
  [/^(\S+) must be a positive number$/, (f) => `${field(f)} phải là số dương.`],
  [/^(\S+) must not be less than (\S+)$/, (f, n) => `${field(f)} không được nhỏ hơn ${n}.`],
  [/^(\S+) must not be greater than (\S+)$/, (f, n) => `${field(f)} không được lớn hơn ${n}.`],
  [/^(\S+) must be a valid ISO 8601 date string$/, (f) => `${field(f)} không phải ngày hợp lệ.`],
  [/^(\S+) must be a Date instance$/, (f) => `${field(f)} không phải ngày hợp lệ.`],
  [/^(\S+) must be a boolean value$/, (f) => `${field(f)} phải là đúng hoặc sai.`],
  [/^(\S+) must be an array$/, (f) => `${field(f)} phải là danh sách.`],
  [/^(\S+) must match .* regular expression$/, (f) => `${field(f)} không đúng định dạng.`],
  [/^(\S+) must be a phone number$/, (f) => `${field(f)} không phải số điện thoại hợp lệ.`],
  [/^(\S+) must be a URL address$/, (f) => `${field(f)} không phải đường dẫn hợp lệ.`],
];

/** Dịch một lỗi class-validator tiếng Anh; câu đã là tiếng Việt hoặc không khớp mẫu thì giữ nguyên. */
export function translateMessage(msg: string): string {
  const m = msg.trim();
  for (const [re, fn] of RULES) {
    const hit = re.exec(m);
    if (hit) return fn(hit[1], hit[2]);
  }
  return msg;
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/** Rút UUID trong thông báo cũ về mã 8 ký tự in hoa. */
export const shortenIds = (text: string) => text.replace(UUID, (id) => id.slice(0, 8).toUpperCase());
