import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Chính sách bảo mật", "Privacy policy");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
