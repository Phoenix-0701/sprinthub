import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Giải chạy", "Races");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
