import DocPage from "@/components/DocPage";
import { TERMS_OF_USE } from "@/lib/site-docs";

export default function TermsPage() {
  return <DocPage title="Điều khoản sử dụng" intro="Áp dụng cho mọi người dùng SprintHub, từ ngày 23/12/2026." sections={TERMS_OF_USE} />;
}
