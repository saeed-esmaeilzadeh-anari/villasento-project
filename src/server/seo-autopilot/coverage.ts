import { db } from "@/lib/db";
import type { SeoCrawlUrl } from "@prisma/client";

/**
 * Persistent crawl-coverage inventory for fair, incremental URL coverage.
 *
 * Instead of always auditing the first `maxUrls` sitemap entries, every
 * discovered URL is stored once and audited in rotating batches:
 *   1. URLs that were never checked come first,
 *   2. then the least-recently checked URLs,
 *   3. important landing/location/listing pages are boosted within ties.
 * This guarantees that over consecutive daily runs the whole public site is
 * eventually covered while keeping the per-run load small and bounded.
 */

export const SEO_CRAWL_INVENTORY_CAP = 5000;

/** Priority hint per URL class — landing/location pages matter most. */
export function classifyUrlPriorityHint(pathname: string): number {
  const path = (pathname || "").toLowerCase();
  if (path === "/" || path === "") return 40;
  if (/^\/l\/[^/]+\/?$/.test(path)) return 35; // location landing pages (buy-villa-mashhad, …)
  if (/^\/(region|city)\//.test(path)) return 35; // location-based SEO pages
  if (/^\/(property|stay)\//.test(path)) return 25; // listings / accommodations
  if (/^\/(article|articles|page|agents|about|contact)/.test(path)) return 15; // content pages
  return 5;
}

export function pathnameOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return "/";
  }
}

/**
 * Upsert discovered sitemap URLs into the persistent inventory (bounded).
 * Never deletes rows and never touches non-SEO tables; existing rows keep
 * their rotation state and only get refreshed metadata.
 */
export async function refreshUrlInventory(
  siteOrigin: string,
  urls: string[],
  options: { runId?: string; now?: Date } = {},
): Promise<{ upserted: number; total: number }> {
  const now = options.now ?? new Date();
  const origin = new URL(siteOrigin).origin;
  const unique = [...new Set(urls)]
    .map((raw) => {
      try {
        const url = new URL(raw, origin);
        url.hash = "";
        if (url.origin !== origin) return null;
        return url;
      } catch {
        return null;
      }
    })
    .filter((url): url is URL => url !== null)
    .slice(0, SEO_CRAWL_INVENTORY_CAP);

  if (unique.length) {
    // Per-row upserts keep every SQLite write window short — one giant
    // transaction for the whole inventory would block concurrent website
    // writes on single-connection cPanel SQLite.
    for (const url of unique) {
      const pathname = url.pathname;
      const priorityHint = classifyUrlPriorityHint(pathname);
      await db.seoCrawlUrl.upsert({
        where: { url: url.toString() },
        create: {
          url: url.toString(),
          pathname,
          priorityHint,
          source: "SITEMAP",
          isActive: true,
          lastSeenInSitemapAt: now,
        },
        update: {
          isActive: true,
          lastSeenInSitemapAt: now,
          priorityHint,
          pathname,
        },
      });
    }
  }

  const total = await db.seoCrawlUrl.count({ where: { isActive: true } });
  return { upserted: unique.length, total };
}

/**
 * Select the next audit batch with fair rotation: never-checked URLs first,
 * then least-recently checked, with important pages boosted inside ties.
 */
export async function selectAuditBatch(limit: number): Promise<SeoCrawlUrl[]> {
  const safeLimit = Math.min(500, Math.max(1, Math.round(limit)));
  return db.seoCrawlUrl.findMany({
    where: { isActive: true },
    orderBy: [{ lastCheckedAt: "asc" }, { priorityHint: "desc" }, { discoveredAt: "asc" }],
    take: safeLimit,
  });
}

/** Coverage counters for the dashboard: discovered / inspected / remaining. */
export async function getCoverageStats(): Promise<{
  total: number;
  checked: number;
  remaining: number;
  lastCheckedAt: string | null;
}> {
  const [total, checked, last] = await Promise.all([
    db.seoCrawlUrl.count({ where: { isActive: true } }),
    db.seoCrawlUrl.count({ where: { isActive: true, lastCheckedAt: { not: null } } }),
    db.seoCrawlUrl.findFirst({
      where: { isActive: true, lastCheckedAt: { not: null } },
      orderBy: { lastCheckedAt: "desc" },
      select: { lastCheckedAt: true },
    }),
  ]);
  return {
    total,
    checked,
    remaining: Math.max(0, total - checked),
    lastCheckedAt: last?.lastCheckedAt?.toISOString() ?? null,
  };
}

export type BatchCheckResult = {
  url: string;
  status: number | null;
  severities: string[];
  failed: boolean;
};

/**
 * Record the outcome of one batch audit: rotation timestamp, HTTP status and
 * the severities observed. Uses one short write per row so concurrent website
 * traffic never waits behind a long transaction on SQLite.
 */
export async function markBatchChecked(
  results: BatchCheckResult[],
  options: { runId?: string; now?: Date } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  if (!results.length) return;
  // One update per row: short write windows instead of a long transaction.
  for (const result of results) {
    await db.seoCrawlUrl.updateMany({
      where: { url: result.url },
      data: {
        lastCheckedAt: now,
        checkCount: { increment: 1 },
        lastStatus: result.status,
        lastCheckRunId: options.runId ?? null,
        lastFindingSeverities: JSON.stringify(result.severities),
      },
    });
  }
}
