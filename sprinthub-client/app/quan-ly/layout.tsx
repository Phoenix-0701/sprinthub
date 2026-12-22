import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Trang quản lý", "Organizer area");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
