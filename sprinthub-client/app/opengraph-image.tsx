import { OG_SIZE, ogImage } from "@/lib/og";

export const alt = "SprintHub";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({ title: "Hệ thống điều hành giải chạy", lines: ["Tìm giải, đăng ký, theo dõi BIB và xem kết quả"], seed: "SprintHub", place: null });
}
