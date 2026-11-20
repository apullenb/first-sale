import type { MetadataRoute } from "next";
import { PUBLIC_PAGES, siteUrl } from "./robots";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return PUBLIC_PAGES.map((page) => ({ url: `${base}${page}` }));
}
