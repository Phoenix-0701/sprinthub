import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Bảng xếp hạng", "Rankings");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
