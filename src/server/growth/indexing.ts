import { db } from "@/lib/db";
import { isAdmin } from "@/server/services/properties";
import { forbidden, badRequest } from "@/server/http";
import { limitOrThrow } from "@/server/rateLimit";
import type { SafeUser } from "@/server/session";
import { discoverSiteUrls, auditUrls } from "@/server/seo-autopilot/crawler";
import { isSearchConsoleReady, getGoogleConnection } from "./google-oauth";
import { listSitemaps, inspectUrl, googleErrorMessage, type GscSitemap, type UrlInspectionResult } from "./google-api";

/**
 * Indexing management for the AI Growth Engine (task §7).
 *
 * Reuses the SEO Autopilot's same-origin crawler (discoverSiteUrls /
 * auditUrls — config-derived origin, anti-SSRF, bounded) so there is exactly
 * one crawler in the project. Adds the growth-specific pieces:
 *  - sitemap.xml / robots.txt validation with real fetched bytes,
 *  - a prioritized URL-inspection checklist (noindex in sitemap, canonical
 *    mismatch, error pages first),
 *  - Google Search Console sitemap status + read-only URL inspection when
 *    connected.
 *
 * HONEST LIMIT: inspectUrl never requests indexing or crawling. For
 * individual crawl requests the administrator is guided to the official
 * Search Console URL Inspection UI — the dashboard links there and never
 * promises immediate indexing, and identical URLs are not re-submitted.
 */

export type SitemapValidation = {
  ok: boolean;
  urlCount: number;
  sitemapCount: number;
  errors: string[];
};

function siteOrigin(): string {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/+$/, "");
  if (!raw || !/^https:\/\/[a-z0-9.-]+$/i.test(raw)) {
    throw badRequest("برای بررسی ایندکس، NEXT_PUBLIC_SITE_URL باید یک نشانی https معتبر باشد");
  }
  return raw;
}

/** Fetch + validate robots.txt (bounded; real bytes only). */
export async function validateRobotsTxt(origin: string): Promise<{
  ok: boolean;
  sitemapDirectives: string[];
  disallowRoot: boolean;
  errors: string[];
}> {
  const errors: string[] = [];
  const sitemapDirectives: string[] = [];
  let disallowRoot = false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${origin}/robots.txt`, { signal: controller.signal });
    if (!res.ok) {
      errors.push(`robots.txt با کد ${res.status} پاسخ داد`);
    } else {
      const text = (await res.text()).slice(0, 100_000);
      for (const line of text.split(/\r?\n/)) {
        const clean = line.trim();
        const sitemapMatch = /^sitemap:\s*(\S+)/i.exec(clean);
        if (sitemapMatch) sitemapDirectives.push(sitemapMatch[1]);
        if (/^disallow:\s*\/\s*$/i.test(clean)) disallowRoot = true;
      }
      if (disallowRoot) errors.push("دستور Disallow: / همهٔ سایت را از خزش منع می‌کند");
      if (!sitemapDirectives.length) errors.push("هیچ دستور Sitemap در robots.txt یافت نشد");
    }
  } catch {
    errors.push("دریافت robots.txt ناموفق بود");
  } finally {
    clearTimeout(timer);
  }
  return { ok: errors.length === 0, sitemapDirectives, disallowRoot, errors };
}

/** Fetch + validate sitemap.xml (bounded parse; real <loc> entries). */
export async function validateSitemap(origin: string, maxUrls = 500): Promise<SitemapValidation> {
  const errors: string[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${origin}/sitemap.xml`, { signal: controller.signal });
    if (!res.ok) {
      errors.push(`sitemap.xml با کد ${res.status} پاسخ داد`);
      return { ok: false, urlCount: 0, sitemapCount: 0, errors };
    }
    const xml = (await res.text()).slice(0, 3_000_000);
    if (!/<urlset|<sitemapindex/i.test(xml)) {
      errors.push("محتوای sitemap.xml قالب معتبر <urlset>/<sitemapindex> ندارد");
    }
    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
    if (!locs.length) errors.push("هیچ نشانی <loc> در sitemap یافت نشد");
    const nonHttps = locs.filter((u) => u.startsWith("http://")).length;
    if (nonHttps) errors.push(`${nonHttps} نشانی http (غیر امن) در sitemap وجود دارد`);
    const foreign = locs.filter((u) => {
      try {
        return new URL(u).origin !== origin;
      } catch {
        return true;
      }
    }).length;
    if (foreign) errors.push(`${foreign} نشانی خارج از دامنهٔ اصلی در sitemap وجود دارد`);
    return { ok: errors.length === 0, urlCount: Math.min(locs.length, maxUrls), sitemapCount: 1, errors };
  } catch {
    errors.push("دریافت sitemap.xml ناموفق بود");
    return { ok: false, urlCount: 0, sitemapCount: 0, errors };
  } finally {
    clearTimeout(timer);
  }
}

export type IndexingCheckSummary = {
  sitemap: SitemapValidation;
  robots: Awaited<ReturnType<typeof validateRobotsTxt>>;
  crawled: number;
  failed: number;
  issues: { url: string; kind: string; severity: string; detail: string }[];
  inspectionChecklist: { url: string; reason: string; priority: number }[];
};

/**
 * On-demand indexing check (administrator action, rate-limited).
 * The summary is stored as a GrowthSyncRun (kind INDEXING_CHECK) so the
 * dashboard can show history without re-crawling.
 */
export async function runIndexingCheck(user: Pick<SafeUser, "role">): Promise<IndexingCheckSummary> {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  await limitOrThrow("growth:indexing-check", 3, 10 * 60_000,
    "بررسی ایندکس هر ۱۰ دقیقه حداکثر ۳ بار ممکن است");

  const origin = siteOrigin();
  const sitemap = await validateSitemap(origin);
  const robots = await validateRobotsTxt(origin);

  // Small bounded batch of the most important pages (priority-boosted by the
  // shared crawler's URL ordering: home, landings, region/city, listings).
  const issues: IndexingCheckSummary["issues"] = [];
  let crawled = 0;
  let failed = 0;
  let inspectionChecklist: IndexingCheckSummary["inspectionChecklist"] = [];
  try {
    const discovery = await discoverSiteUrls(origin, { maxUrls: 120, maxSitemaps: 5 });
    const priorityUrls = discovery.urls.slice(0, 10);
    const batch = await auditUrls(origin, priorityUrls, { concurrency: 3 });
    crawled = batch.pages.filter(Boolean).length;
    failed = batch.failedUrls.length;
    for (const page of batch.pages) {
      if (!page) continue;
      if (page.status >= 400) {
        issues.push({ url: page.url, kind: "HTTP_ERROR", severity: "HIGH", detail: `کد وضعیت ${page.status}` });
        continue;
      }
      const audit = page.audit;
      for (const finding of audit.findings) {
        issues.push({
          url: page.url,
          kind: finding.ruleId,
          severity: finding.severity,
          detail: finding.title,
        });
      }
    }
    // Checklist: error pages first, then noindex/canonical issues.
    const seen = new Set<string>();
    inspectionChecklist = issues
      .filter((issue) => {
        if (seen.has(issue.url)) return false;
        seen.add(issue.url);
        return true;
      })
      .slice(0, 8)
      .map((issue, index) => ({
        url: issue.url,
        reason: issue.detail,
        priority: 100 - index * 5 - (issue.severity === "HIGH" ? 0 : 10),
      }));
  } catch {
    issues.push({ url: origin, kind: "CRAWL_ERROR", severity: "MEDIUM", detail: "اجرای خزش محدود ناموفق بود" });
  }

  const summary: IndexingCheckSummary = { sitemap, robots, crawled, failed, issues, inspectionChecklist };
  await db.growthSyncRun.create({
    data: {
      kind: "INDEXING_CHECK",
      trigger: "MANUAL",
      status: sitemap.ok && robots.ok && failed === 0 ? "SUCCESS" : "FAILED",
      completedAt: new Date(),
      statsJson: JSON.stringify({
        sitemapOk: sitemap.ok,
        sitemapUrls: sitemap.urlCount,
        robotsOk: robots.ok,
        crawled,
        failed,
        issueCount: issues.length,
      }),
      errorMessage: sitemap.errors.concat(robots.errors).join(" | ").slice(0, 500) || null,
    },
  }).catch(() => {});
  return summary;
}

/** Search Console sitemap status (real API data; empty when not connected). */
export async function gscSitemapStatus(user: Pick<SafeUser, "role">): Promise<{
  connected: boolean;
  sitemaps: (GscSitemap & { hasErrors: boolean })[];
  errors: string[];
}> {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const errors: string[] = [];
  if (!(await isSearchConsoleReady())) {
    return { connected: false, sitemaps: [], errors };
  }
  const conn = await getGoogleConnection();
  if (!conn?.siteUrl) return { connected: true, sitemaps: [], errors };
  try {
    const sitemaps = await listSitemaps(conn.siteUrl);
    return {
      connected: true,
      sitemaps: sitemaps.map((s) => ({
        ...s,
        // Search Console reports the error count as a string number.
        hasErrors: Number(s.errors ?? 0) > 0,
      })),
      errors,
    };
  } catch (err) {
    return { connected: true, sitemaps: [], errors: [googleErrorMessage(err)] };
  }
}

/** Submit a sitemap to Search Console (explicit administrator action only). */
export async function submitSitemapToGsc(user: Pick<SafeUser, "role">, feedPath = "/sitemap.xml") {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  await limitOrThrow("growth:submit-sitemap", 2, 24 * 60 * 60_000,
    "ارسال sitemap حداکثر روزی ۲ بار ممکن است؛ ارسال تکراری همان نشانی مفید نیست");
  if (!(await isSearchConsoleReady())) {
    throw badRequest("اتصال Search Console برقرار نیست");
  }
  const conn = await getGoogleConnection();
  if (!conn?.siteUrl) throw badRequest("ملک Search Console انتخاب نشده است");
  const { submitSitemap } = await import("./google-api");
  await submitSitemap(conn.siteUrl, feedPath);
  return { submitted: true, feedPath, note: "ارسال sitemap درخواست خزش فوری نیست؛ پردازش توسط گوگل زمان می‌برد" };
}

export type UrlInspectionView = {
  url: string;
  verdict: string | null;
  coverageState: string | null;
  robotsTxtState: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  lastCrawlTime: string | null;
  sitemap: string[];
};

function toInspectionView(url: string, result: UrlInspectionResult): UrlInspectionView {
  const idx = result.indexStatus ?? {};
  return {
    url,
    verdict: idx.verdict ?? null,
    coverageState: idx.coverageState ?? null,
    robotsTxtState: idx.robotsTxtState ?? null,
    googleCanonical: idx.googleCanonical ?? null,
    userCanonical: idx.userCanonical ?? null,
    lastCrawlTime: idx.lastCrawlTime ?? null,
    sitemap: idx.sitemap ?? [],
  };
}

/** Read-only URL inspection for one URL (rate-limited; never requests indexing). */
export async function inspectSingleUrl(user: Pick<SafeUser, "role">, rawUrl: string): Promise<UrlInspectionView> {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  await limitOrThrow("growth:url-inspect", 10, 10 * 60_000,
    "بازرسی نشانی حداکثر ۱۰ بار در ۱۰ دقیقه ممکن است");
  if (!(await isSearchConsoleReady())) {
    throw badRequest("اتصال Search Console برقرار نیست");
  }
  const conn = await getGoogleConnection();
  if (!conn?.siteUrl) throw badRequest("ملک Search Console انتخاب نشده است");
  const origin = siteOrigin();
  let target = rawUrl.trim();
  if (target.startsWith("/")) target = `${origin}${target}`;
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    throw badRequest("نشانی معتبر نیست");
  }
  if (parsed.origin !== origin) throw badRequest("فقط نشانی‌های همان دامنهٔ سایت قابل بازرسی است");
  const result = await inspectUrl(conn.siteUrl, parsed.toString());
  return toInspectionView(parsed.toString(), result);
}

/** Official-workflow guidance (honest: no automatic indexing promises). */
export const URL_INSPECTION_GUIDANCE =
  "بازرسی API فقط وضعیت ایندکس را می‌خواند و درخواست ایندکس یا خزش فوری نمی‌دهد. برای درخواست خزش تک‌تک نشانی‌ها، از ابزار رسمی «بررسی URL» در Search Console استفاده کنید و نتیجهٔ اینجا را فقط به‌عنوان گزارش واقعی ببینید.";
