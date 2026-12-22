import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Trung tâm trợ giúp", "Help center");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
