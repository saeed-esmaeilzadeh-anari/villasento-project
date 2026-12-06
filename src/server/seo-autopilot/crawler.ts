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
  const startedAt = new Date().toISOString();
  const discovery = await discoverSiteUrls(siteOrigin, options);
  const audited = await auditUrls(siteOrigin, discovery.urls, options);
  return {
    siteOrigin: discovery.siteOrigin,
    startedAt,
    completedAt: new Date().toISOString(),
    sitemapCount: discovery.sitemapCount,
    discoveredUrlCount: discovery.urls.length,
    fetchedPageCount: audited.pages.length,
    pages: audited.pages,
    findings: audited.pages.flatMap((page) => page.audit.findings),
    errors: [...discovery.errors, ...audited.errors],
  };
}

export type SeoDiscoveryResult = {
  siteOrigin: string;
  sitemapCount: number;
  /** Same-origin URLs discovered from the sitemap tree, in discovery order. */
  urls: string[];
  errors: SeoCrawlerError[];
};

/**
 * Walk the sitemap index/urlset tree (bounded) and collect same-origin page
 * URLs without fetching any page. Discovery never follows redirects and never
 * leaves the configured origin.
 */
export async function discoverSiteUrls(
  siteOrigin: string,
  options: SeoCrawlerOptions = {},
): Promise<SeoDiscoveryResult> {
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

  const maxSitemaps = positiveInteger(options.maxSitemaps, 10, 20);
  const timeoutMs = positiveInteger(options.timeoutMs, 10_000, 30_000);
  const maxSitemapBytes = positiveInteger(options.maxSitemapBytes, 2_000_000, 5_000_000);
  const maxUrls = positiveInteger(options.maxUrls, 100, 5000);
  const fetcher = options.fetcher ?? fetch;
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

  return {
    siteOrigin: originUrl.origin,
    sitemapCount: visitedSitemaps.size,
    urls: [...pageUrls.keys()],
    errors,
  };
}

export type SeoAuditBatchResult = {
  siteOrigin: string;
  pages: SeoCrawledPage[];
  /** Pages whose HTTP fetch failed or returned a non-HTML response. */
  failedUrls: { url: string; code: SeoCrawlerError["code"]; message: string }[];
  errors: SeoCrawlerError[];
};

/**
 * Fetch and audit a specific list of same-origin URLs with bounded
 * concurrency. Used for fair, rotating batch coverage so the whole site is
 * eventually inspected instead of always the first `maxUrls` sitemap entries.
 */
export async function auditUrls(
  siteOrigin: string,
  urls: string[],
  options: SeoCrawlerOptions = {},
): Promise<SeoAuditBatchResult> {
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

  const concurrency = positiveInteger(options.concurrency, 3, 5);
  const timeoutMs = positiveInteger(options.timeoutMs, 10_000, 30_000);
  const maxHtmlBytes = positiveInteger(options.maxHtmlBytes, 1_000_000, 2_000_000);
  const fetcher = options.fetcher ?? fetch;

  const uniqueUrls = [...new Set(urls)].filter((raw) => {
    try {
      return safeSameOriginUrl(raw, originUrl, originUrl.origin) !== null;
    } catch {
      return false;
    }
  });

  const pages: (SeoCrawledPage | undefined)[] = new Array(uniqueUrls.length);
  const errors: SeoCrawlerError[] = [];
  const failedUrls: SeoAuditBatchResult["failedUrls"] = [];
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= uniqueUrls.length) return;
      const pageUrl = new URL(uniqueUrls[index]);

      try {
        const response = await fetchWithTimeout(fetcher, pageUrl, timeoutMs);
        const contentType = response.headers.get("content-type") ?? "";
        if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
          const error: SeoCrawlerError = {
            url: pageUrl.toString(),
            code: "PAGE_NOT_HTML",
            message: "Page response is not HTML (HTTP " + response.status + ", " + (contentType || "unknown content type") + ")",
          };
          errors.push(error);
          failedUrls.push({ url: error.url, code: error.code, message: error.message });
          continue;
        }

        let html: string;
        try {
          html = await readTextLimited(response, maxHtmlBytes);
        } catch {
          const error: SeoCrawlerError = {
            url: pageUrl.toString(),
            code: "PAGE_TOO_LARGE",
            message: "Page response exceeded the configured HTML size limit",
          };
          errors.push(error);
          failedUrls.push({ url: error.url, code: error.code, message: error.message });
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
        const message = error instanceof Error ? error.message : "Page request failed";
        errors.push({ url: pageUrl.toString(), code: "PAGE_FETCH", message });
        failedUrls.push({ url: pageUrl.toString(), code: "PAGE_FETCH", message });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, () => worker()));
  return {
    siteOrigin: originUrl.origin,
    pages: pages.filter((page): page is SeoCrawledPage => Boolean(page)),
    failedUrls,
    errors,
  };
}
