import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/seoJson";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/api/files/"],
        // /api/  — JSON endpoints, never indexable (X-Robots-Tag doubles up).
        // /go/   — tracked share-link redirect codes (302 hop to the real
        //          target); no indexable content, pure crawl-budget noise.
        disallow: ["/api/", "/go/"],
      },
    ],
    sitemap: siteUrl("/sitemap.xml"),
  };
}
