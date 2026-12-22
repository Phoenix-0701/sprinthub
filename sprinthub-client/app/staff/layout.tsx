import { titled } from "@/lib/site";

export const generateMetadata = () => titled("Nhân viên giải", "Race staff");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
