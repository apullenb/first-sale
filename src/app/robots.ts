import type { MetadataRoute } from "next";

export const PUBLIC_PAGES = ["/login", "/signup", "/demo"];

// The app's own address: BETTER_AUTH_URL, then Vercel's production URL, then local dev
export function siteUrl(): string {
  const configured = process.env.BETTER_AUTH_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  return vercel ? `https://${vercel}` : "http://localhost:3000";
}

// Only the sign-in pages and demo are crawlable; signed-in pages stay out of search
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: PUBLIC_PAGES.map((page) => `${page}$`), disallow: "/" },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
