import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Điều khoản sử dụng", "Terms of use");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
