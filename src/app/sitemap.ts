import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { LANDINGS } from "@/lib/landings";
import { cityNameToSlug } from "@/server/services/properties";
import {
  indexableRegions,
  isIndexableArticle,
  isIndexableCmsPage,
  isValidSitemapSegment,
  landingInventoryCount,
  MIN_INDEXABLE_LISTINGS,
  publishedPropertyWhere,
} from "@/server/seoIndexability";
import { siteUrl } from "@/lib/seoJson";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const [properties, articles, pages, cities, regions, landingCounts, cityCounts, cityMaxUpdates, stayProperties, stayCityCounts, stayRegionCounts] = await Promise.all([
    db.property.findMany({
      // Bookable stays (transactionType STAY) are indexed under /stay/{slug}
      // below — keeping them out of /property/ prevents one listing having
      // two canonical, self-referencing URLs in the sitemap.
      where: { ...publishedPropertyWhere(now), transactionType: { not: "STAY" } },
      select: { slug: true, updatedAt: true },
      take: 50000,
      orderBy: { updatedAt: "desc" },
    }),
    db.article.findMany({
      where: { isPublished: true },
      select: { slug: true, content: true, updatedAt: true },
      take: 5000,
      orderBy: { updatedAt: "desc" },
    }),
    db.cmsPage.findMany({
      where: { isPublished: true },
      select: { slug: true, content: true, updatedAt: true },
      take: 1000,
      orderBy: { updatedAt: "desc" },
    }),
    db.city.findMany({
      where: { properties: { some: publishedPropertyWhere(now) } },
      select: { id: true, name: true },
      take: 2000,
      orderBy: { name: "asc" },
    }),
    indexableRegions(now),
    Promise.all(LANDINGS.map(async (landing) => ({
      slug: landing.slug,
      count: await landingInventoryCount(landing, now),
    }))),
    db.property.groupBy({
      by: ["cityId"],
      where: { ...publishedPropertyWhere(now), cityId: { not: null } },
      _count: { _all: true },
    }),
    // real lastModified per city = newest published listing update
    db.property.groupBy({
      by: ["cityId"],
      where: { ...publishedPropertyWhere(now), cityId: { not: null } },
      _max: { updatedAt: true },
    }),
    // ── stays (bookable accommodations, /stay section) ──
    // transactionType STAY mirrors STAY_WHERE — only real bookable stays get
    // /stay/{...} URLs (a SALE/RENT listing with basePrice>0 must never leak here).
    db.property.findMany({
      where: { ...publishedPropertyWhere(now), transactionType: "STAY", basePrice: { gt: 0 } },
      select: { slug: true, updatedAt: true },
      take: 50000,
      orderBy: { updatedAt: "desc" },
    }),
    db.property.groupBy({
      by: ["cityId"],
      where: { ...publishedPropertyWhere(now), transactionType: "STAY", basePrice: { gt: 0 }, cityId: { not: null } },
      _count: { _all: true },
    }),
    db.property.groupBy({
      by: ["regionId"],
      where: { ...publishedPropertyWhere(now), transactionType: "STAY", basePrice: { gt: 0 }, regionId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const indexableArticleCount = articles.filter((article) => isIndexableArticle(article.content)).length;
  // Root URL without trailing slash — must match the rendered <link rel="canonical">
  // exactly (Next.js metadata normalizes the root canonical to no trailing slash).
  const entries: MetadataRoute.Sitemap = [{ url: siteUrl("/").replace(/\/$/, "") }];
  if (indexableArticleCount >= MIN_INDEXABLE_LISTINGS) entries.push({ url: siteUrl("/articles") });

  for (const landing of LANDINGS) {
    const count = landingCounts.find((entry) => entry.slug === landing.slug)?.count ?? 0;
    if (count >= MIN_INDEXABLE_LISTINGS && isValidSitemapSegment(landing.slug)) {
      entries.push({ url: siteUrl("/l/" + landing.slug) });
    }
  }

  const cityInventory = new Map<string, number>();
  for (const row of cityCounts) {
    if (row.cityId) cityInventory.set(row.cityId, row._count._all);
  }
  const cityLastModified = new Map<string, Date>();
  for (const row of cityMaxUpdates) {
    if (row.cityId && row._max.updatedAt) cityLastModified.set(row.cityId, row._max.updatedAt);
  }
  for (const city of cities) {
    const slug = cityNameToSlug(city.name);
    if ((cityInventory.get(city.id) ?? 0) >= MIN_INDEXABLE_LISTINGS && isValidSitemapSegment(slug)) {
      const lastModified = cityLastModified.get(city.id);
      entries.push({ url: siteUrl("/city/" + slug), ...(lastModified ? { lastModified } : {}) });
    }
  }

  for (const region of regions) {
    if (isValidSitemapSegment(region.nameEn)) {
      entries.push({ url: siteUrl("/region/" + region.nameEn), lastModified: region.updatedAt });
    }
  }

  for (const property of properties) {
    const segment = isValidSitemapSegment(property.slug) ? property.slug : null;
    if (segment) {
      entries.push({
        url: siteUrl("/property/" + encodeURIComponent(segment)),
        lastModified: property.updatedAt,
      });
    }
  }

  for (const article of articles) {
    if (isValidSitemapSegment(article.slug) && isIndexableArticle(article.content)) {
      entries.push({
        url: siteUrl("/article/" + encodeURIComponent(article.slug)),
        lastModified: article.updatedAt,
      });
    }
  }

  for (const page of pages) {
    if (isValidSitemapSegment(page.slug) && isIndexableCmsPage(page.content)) {
      entries.push({
        url: siteUrl("/page/" + encodeURIComponent(page.slug)),
        lastModified: page.updatedAt,
      });
    }
  }

  // ── stay pages: index page + place pages with real inventory + stay details ──
  const stayCityInventory = new Map<string, number>();
  for (const row of stayCityCounts) {
    if (row.cityId) stayCityInventory.set(row.cityId, row._count._all);
  }
  if (stayProperties.length >= MIN_INDEXABLE_LISTINGS) {
    entries.push({ url: siteUrl("/stay") });
    for (const city of cities) {
      const slug = cityNameToSlug(city.name);
      if ((stayCityInventory.get(city.id) ?? 0) >= MIN_INDEXABLE_LISTINGS && isValidSitemapSegment(slug)) {
        entries.push({ url: siteUrl("/stay/" + slug) });
      }
    }
    const stayRegionInventory = new Map<string, number>();
    for (const row of stayRegionCounts) {
      if (row.regionId) stayRegionInventory.set(row.regionId, row._count._all);
    }
    for (const region of regions) {
      if (isValidSitemapSegment(region.nameEn) && (stayRegionInventory.get(region.id) ?? 0) >= MIN_INDEXABLE_LISTINGS) {
        entries.push({ url: siteUrl("/stay/" + region.nameEn) });
      }
    }
  }
  for (const stay of stayProperties) {
    const segment = isValidSitemapSegment(stay.slug) ? stay.slug : null;
    if (segment) {
      entries.push({
        url: siteUrl("/stay/" + encodeURIComponent(segment)),
        lastModified: stay.updatedAt,
      });
    }
  }

  const unique = new Map<string, MetadataRoute.Sitemap[number]>();
  for (const entry of entries) unique.set(entry.url, entry);
  return [...unique.values()];
}
