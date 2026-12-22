import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/quan-ly", "/staff", "/cua-toi", "/verify-email", "/reset-password", "/accept-invitation"] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
