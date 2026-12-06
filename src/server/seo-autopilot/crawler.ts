import { auditSeoHtmlPage } from "./html-audit.ts";
import type { SeoPageAuditResult, SeoRuleFinding } from "./types.ts";

export type SeoCrawlerOptions = {
  maxUrls?: number;
  maxSitemaps?: number;
  concurrency?: number;
  timeoutMs?: number;
  maxHtmlBytes?: number;
  maxSitemapBytes?: number;
  fetcher?: (input: string | URL, init?: RequestInit) => Promise<Response>;
};

export type SeoCrawlerError = {
  url: string;
  code: "SITEMAP_HTTP" | "SITEMAP_INVALID" | "SITEMAP_TOO_LARGE" | "PAGE_FETCH" | "PAGE_TOO_LARGE" | "PAGE_NOT_HTML";
  message: string;
};

export type SeoCrawledPage = {
  url: string;
  status: number;
  contentType: string;
  audit: SeoPageAuditResult;
};

export type SeoSiteAuditResult = {
  siteOrigin: string;
  startedAt: string;
  completedAt: string;
  sitemapCount: number;
  discoveredUrlCount: number;
  fetchedPageCount: number;
  pages: SeoCrawledPage[];
  findings: SeoRuleFinding[];
  errors: SeoCrawlerError[];
};

/** Decode the XML entities relevant to URL text nodes without executing XML entities. */
function decodeXmlText(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .trim();
}

function extractLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi)]
    .map((match) => decodeXmlText(match[1]))
    .filter(Boolean);
}

function safeSameOriginUrl(raw: string, base: URL, origin: string): URL | null {
  try {
    const url = new URL(raw, base);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== origin) {
      return null;
    }
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error("Response exceeds configured byte limit");
  }

  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new Error("Response exceeds configured byte limit");
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let output = "";

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Response exceeds configured byte limit");
      }
      output += decoder.decode(result.value, { stream: true });
    }
    output += decoder.decode();
    return output;
  } finally {
    reader.releaseLock();
  }
}

function positiveInteger(value: number | undefined, fallback: number, max: number): number {
  if (value == null) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError("Crawler limits must be positive integers");
  }
  return Math.min(value, max);
}

async function fetchWithTimeout(
  fetcher: (input: string | URL, init?: RequestInit) => Promise<Response>,
  url: URL,
  timeoutMs: number,
): Promise<Response> {
  return fetcher(url, {
    method: "GET",
    redirect: "manual",
    headers: {
      "accept": "text/html,application/xhtml+xml,application/xml,text/xml;q=0.9,*/*;q=0.1",
      "user-agent": "VillaSentoSeoAudit/1.0 (+https://www.vilasento.ir/)",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/**
 * Read-only sitemap crawler. Requests are restricted to the configured site
 * origin, redirects are not followed, and response bodies have byte limits.
 * This module does not mutate pages or any application data.
 */
export async function crawlAndAuditSite(
  siteOrigin: string,
  options: SeoCrawlerOptions = {},
): Promise<SeoSiteAuditResult> {
  let originUrl: URL;
  try {
    originUrl = new URL(siteOrigin);
  } catch {
    throw new TypeError("siteOrigin must be a valid absolute URL");
  }
  if (
    (originUrl.protocol !== "https:" && originUrl.protocol !== "http:") ||
    originUrl.username ||
    originUrl.password ||
    originUrl.pathname !== "/" ||
    originUrl.search ||
    originUrl.hash
  ) {
    throw new TypeError("siteOrigin must be an HTTP(S) origin without path, credentials or query");
  }

  const maxUrls = positiveInteger(options.maxUrls, 100, 500);
  const maxSitemaps = positiveInteger(options.maxSitemaps, 10, 20);
  const concurrency = positiveInteger(options.concurrency, 3, 5);
  const timeoutMs = positiveInteger(options.timeoutMs, 10_000, 30_000);
  const maxHtmlBytes = positiveInteger(options.maxHtmlBytes, 1_000_000, 2_000_000);
  const maxSitemapBytes = positiveInteger(options.maxSitemapBytes, 2_000_000, 5_000_000);
  const fetcher = options.fetcher ?? fetch;
  const startedAt = new Date().toISOString();
  const errors: SeoCrawlerError[] = [];
  const sitemapQueue: URL[] = [new URL("/sitemap.xml", originUrl)];
  const visitedSitemaps = new Set<string>();
  const pageUrls = new Map<string, URL>();

  while (sitemapQueue.length > 0 && visitedSitemaps.size < maxSitemaps && pageUrls.size < maxUrls) {
    const sitemapUrl = sitemapQueue.shift()!;
    if (visitedSitemaps.has(sitemapUrl.toString())) continue;
    visitedSitemaps.add(sitemapUrl.toString());

    try {
      const response = await fetchWithTimeout(fetcher, sitemapUrl, timeoutMs);
      if (response.status !== 200) {
        errors.push({
          url: sitemapUrl.toString(),
          code: "SITEMAP_HTTP",
          message: "Sitemap returned HTTP " + response.status,
        });
        continue;
      }

      let xml: string;
      try {
        xml = await readTextLimited(response, maxSitemapBytes);
      } catch {
        errors.push({
          url: sitemapUrl.toString(),
          code: "SITEMAP_TOO_LARGE",
          message: "Sitemap response exceeded the configured size limit",
        });
        continue;
      }

      const locs = extractLocs(xml);
      if (locs.length === 0 || !/<(?:urlset|sitemapindex)\b/i.test(xml)) {
        errors.push({
          url: sitemapUrl.toString(),
          code: "SITEMAP_INVALID",
          message: "Sitemap XML did not contain a supported urlset or sitemapindex with loc entries",
        });
        continue;
      }

      if (/<sitemapindex\b/i.test(xml)) {
        for (const loc of locs) {
          if (visitedSitemaps.size + sitemapQueue.length >= maxSitemaps) break;
          const child = safeSameOriginUrl(loc, sitemapUrl, originUrl.origin);
          if (child && !visitedSitemaps.has(child.toString())) sitemapQueue.push(child);
        }
      } else {
        for (const loc of locs) {
          if (pageUrls.size >= maxUrls) break;
          const page = safeSameOriginUrl(loc, sitemapUrl, originUrl.origin);
          if (page) pageUrls.set(page.toString(), page);
        }
      }
    } catch (error) {
      errors.push({
        url: sitemapUrl.toString(),
        code: "PAGE_FETCH",
        message: error instanceof Error ? error.message : "Sitemap request failed",
      });
    }
  }

  const urls = [...pageUrls.values()];
  const pages: SeoCrawledPage[] = new Array(urls.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= urls.length) return;
      const pageUrl = urls[index];

      try {
        const response = await fetchWithTimeout(fetcher, pageUrl, timeoutMs);
        const contentType = response.headers.get("content-type") ?? "";
        if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
          errors.push({
            url: pageUrl.toString(),
            code: "PAGE_NOT_HTML",
            message: "Page response is not HTML (HTTP " + response.status + ", " + (contentType || "unknown content type") + ")",
          });
          continue;
        }

        let html: string;
        try {
          html = await readTextLimited(response, maxHtmlBytes);
        } catch {
          errors.push({
            url: pageUrl.toString(),
            code: "PAGE_TOO_LARGE",
            message: "Page response exceeded the configured HTML size limit",
          });
          continue;
        }

        const audit = auditSeoHtmlPage({
          url: pageUrl.toString(),
          siteOrigin: originUrl.origin,
          status: response.status,
          html,
          sitemapListed: true,
        });
        pages[index] = {
          url: pageUrl.toString(),
          status: response.status,
          contentType,
          audit,
        };
      } catch (error) {
        errors.push({
          url: pageUrl.toString(),
          code: "PAGE_FETCH",
          message: error instanceof Error ? error.message : "Page request failed",
        });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, () => worker()));
  const completedPages = pages.filter((page): page is SeoCrawledPage => Boolean(page));
  const findings = completedPages.flatMap((page) => page.audit.findings);

  return {
    siteOrigin: originUrl.origin,
    startedAt,
    completedAt: new Date().toISOString(),
    sitemapCount: visitedSitemaps.size,
    discoveredUrlCount: pageUrls.size,
    fetchedPageCount: completedPages.length,
    pages: completedPages,
    findings,
    errors,
  };
}
