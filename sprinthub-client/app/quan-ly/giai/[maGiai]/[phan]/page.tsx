"use client";

import { useParams } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { sx } from "@/lib/sx";

const LATER: Record<string, [string, string]> = {
  "dieu-hanh": ["ops", "Điều hành ngày chạy"],
  "ket-qua": ["res", "Kết quả, công bố"],
  "khieu-nai": ["disp", "Khiếu nại"],
  "thong-ke": ["stat", "Thống kê, báo cáo"],
  "chung-nhan": ["cert", "Mẫu chứng nhận"],
};

/** Các mục của ngày chạy và sau giải: dựng ở đợt 4. */
export default function Later() {
  const { maGiai, phan } = useParams<{ maGiai: string; phan: string }>();
  const [key, title] = LATER[phan] ?? ["", "Không có mục này"];
  return (
    <AdminShell maGiai={maGiai} active={key}>
      <h1 style={sx("margin:0;font-size:26px;font-weight:800")}>{title}</h1>
      <p style={sx("margin:8px 0 0;max-width:60ch;color:#3A4663")}>{key ? "Màn này thuộc đợt 4 (ngày chạy, kết quả, khiếu nại, thống kê, chứng nhận) và sẽ được dựng theo bản thiết kế." : "Đường dẫn không đúng."}</p>
    </AdminShell>
  );
}
