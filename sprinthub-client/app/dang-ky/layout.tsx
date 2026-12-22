import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Tạo tài khoản", "Create an account");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
