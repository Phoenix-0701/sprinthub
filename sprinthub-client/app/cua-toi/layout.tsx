import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Trang của tôi", "My page");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
