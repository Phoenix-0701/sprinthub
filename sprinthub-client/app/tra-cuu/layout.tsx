import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Tra cứu BIB", "BIB lookup");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
