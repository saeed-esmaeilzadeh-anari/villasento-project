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

// The sitemap must always reflect the database of the server that serves it.
// VillaSento is built on a different machine than it runs on (Windows build →
// cPanel host), so a build-time prerender would ship the BUILD machine's data.
// force-dynamic regenerates it per request from the host's own SQLite file;
// crawler traffic to sitemap.xml is tiny, and `safe()` below keeps one failing
// section from ever breaking the response.
export const dynamic = "force-dynamic";

/**
 * One failing section must never break the whole sitemap response. If a query
 * runs against an out-of-date database (e.g. a SQLite file missing Phase 4/5
 * columns), that section degrades to "no URLs" with a logged reason, while
 * every other section stays complete. The full set of URLs returns
 * automatically once the database schema is brought up to date
 * (scripts/production-bootstrap.cjs adds the missing columns additively, with
 * a safety backup, and never rewrites rows).
 */
async function safe<T>(query: Promise<T>, section: string, fallback: T): Promise<T> {
  try {
    return await query;
  } catch (error) {
    console.error(
      `[sitemap] section "${section}" degraded to empty — database schema may be behind; run scripts/production-bootstrap.cjs. Reason:`,
      error instanceof Error ? error.message : error
    );
    return fallback;
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const [properties, articles, pages, cities, regions, landingCounts, cityCounts, cityMaxUpdates, stayProperties, stayCityCounts, stayRegionCounts, agents] = await Promise.all([
    safe(
      db.property.findMany({
        // Bookable stays (transactionType STAY) are indexed under /stay/{slug}
        // below — keeping them out of /property/ prevents one listing having
        // two canonical, self-referencing URLs in the sitemap.
        where: { ...publishedPropertyWhere(now), transactionType: { not: "STAY" } },
        select: { slug: true, updatedAt: true },
        take: 50000,
        orderBy: { updatedAt: "desc" },
      }),
      "properties",
      [] as Array<{ slug: string | null; updatedAt: Date }>
    ),
    safe(
      db.article.findMany({
        where: { isPublished: true },
        select: { slug: true, content: true, updatedAt: true },
        take: 5000,
        orderBy: { updatedAt: "desc" },
      }),
      "articles",
      [] as Array<{ slug: string | null; content: string; updatedAt: Date }>
    ),
    safe(
      db.cmsPage.findMany({
        where: { isPublished: true },
        select: { slug: true, content: true, updatedAt: true },
        take: 1000,
        orderBy: { updatedAt: "desc" },
      }),
      "pages",
      [] as Array<{ slug: string | null; content: string; updatedAt: Date }>
    ),
    safe(
      db.city.findMany({
        where: { properties: { some: publishedPropertyWhere(now) } },
        select: { id: true, name: true },
        take: 2000,
        orderBy: { name: "asc" },
      }),
      "cities",
      [] as Array<{ id: string; name: string }>
    ),
    safe(indexableRegions(now), "regions", [] as Awaited<ReturnType<typeof indexableRegions>>),
    safe(
      Promise.all(
        LANDINGS.map(async (landing) => ({
          slug: landing.slug,
          count: await landingInventoryCount(landing, now),
        }))
      ),
      "landings",
      [] as Array<{ slug: string; count: number }>
    ),
    safe(
      db.property.groupBy({
        by: ["cityId"],
        where: { ...publishedPropertyWhere(now), cityId: { not: null } },
        _count: { _all: true },
      }),
      "city-counts",
      [] as Array<{ cityId: string | null; _count: { _all: number } }>
    ),
    // real lastModified per city = newest published listing update
    safe(
      db.property.groupBy({
        by: ["cityId"],
        where: { ...publishedPropertyWhere(now), cityId: { not: null } },
        _max: { updatedAt: true },
      }),
      "city-lastmod",
      [] as Array<{ cityId: string | null; _max: { updatedAt: Date | null } }>
    ),
    // ── stays (bookable accommodations, /stay section) ──
    // transactionType STAY mirrors STAY_WHERE — only real bookable stays get
    // /stay/{...} URLs (a SALE/RENT listing with basePrice>0 must never leak here).
    safe(
      db.property.findMany({
        where: { ...publishedPropertyWhere(now), transactionType: "STAY", basePrice: { gt: 0 } },
        select: { slug: true, updatedAt: true },
        take: 50000,
        orderBy: { updatedAt: "desc" },
      }),
      "stays",
      [] as Array<{ slug: string | null; updatedAt: Date }>
    ),
    safe(
      db.property.groupBy({
        by: ["cityId"],
        where: { ...publishedPropertyWhere(now), transactionType: "STAY", basePrice: { gt: 0 }, cityId: { not: null } },
        _count: { _all: true },
      }),
      "stay-city-counts",
      [] as Array<{ cityId: string | null; _count: { _all: number } }>
    ),
    safe(
      db.property.groupBy({
        by: ["regionId"],
        where: { ...publishedPropertyWhere(now), transactionType: "STAY", basePrice: { gt: 0 }, regionId: { not: null } },
        _count: { _all: true },
      }),
      "stay-region-counts",
      [] as Array<{ regionId: string | null; _count: { _all: number } }>
    ),
    safe(
      db.agentProfile.findMany({
        where: { isActive: true, slug: { not: null }, user: { isBlocked: false } },
        select: { slug: true, createdAt: true },
        take: 2000,
      }),
      "agents",
      [] as Array<{ slug: string | null; createdAt: Date }>
    ),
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

  // ── blog category & tag pages (real DB rows with published articles) ──
  const [articleCategories, articleTagCounts] = await Promise.all([
    safe(
      db.articleCategory.findMany({
        select: { slug: true, sort: true, _count: { select: { articles: { where: { isPublished: true } } } } },
        orderBy: { sort: "asc" },
        take: 100,
      }),
      "article-categories",
      [] as Array<{ slug: string; sort: number; _count: { articles: number } }>
    ),
    safe(
      db.articleTagOnArticle.groupBy({
        by: ["tagId"],
        where: { article: { isPublished: true } },
        _count: { _all: true },
      }),
      "article-tag-counts",
      [] as Array<{ tagId: string; _count: { _all: number } }>
    ),
  ]);
  const tagSlugById = new Map(
    await safe(
      db.articleTag.findMany({ select: { id: true, slug: true } }),
      "article-tag-slugs",
      [] as Array<{ id: string; slug: string }>,
    ).then((rows) => rows.map((r) => [r.id, r.slug] as const)),
  );
  const articleTags = articleTagCounts
    .map((c) => ({ slug: tagSlugById.get(c.tagId), _count: { articles: c._count._all } }))
    .filter((t): t is { slug: string; _count: { articles: number } } => Boolean(t.slug));
  for (const category of articleCategories) {
    if (category._count.articles >= MIN_INDEXABLE_LISTINGS && isValidSitemapSegment(category.slug)) {
      entries.push({ url: siteUrl("/articles/category/" + encodeURIComponent(category.slug)) });
    }
  }
  for (const tag of articleTags) {
    if (tag._count.articles >= MIN_INDEXABLE_LISTINGS && isValidSitemapSegment(tag.slug)) {
      entries.push({ url: siteUrl("/articles/tag/" + encodeURIComponent(tag.slug)) });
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

  // ── public agent profiles (slug = opt-in by admin) ──
  for (const agent of agents) {
    if (agent.slug && isValidSitemapSegment(agent.slug)) {
      entries.push({
        url: siteUrl("/agents/" + encodeURIComponent(agent.slug)),
        lastModified: agent.createdAt,
      });
    }
  }

  const unique = new Map<string, MetadataRoute.Sitemap[number]>();
  for (const entry of entries) unique.set(entry.url, entry);
  return [...unique.values()];
}
