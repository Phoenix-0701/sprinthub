import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Đăng nhập", "Sign in");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
