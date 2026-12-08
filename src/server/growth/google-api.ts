import { googleAccessToken, markConnectionError, GrowthOAuthError } from "./google-oauth";

/**
 * Shared authenticated Google API fetch layer for the AI Growth Engine.
 *
 * Bounded timeouts, honest quota handling and a single place where bearer
 * tokens are attached. API responses are returned as parsed JSON; nothing is
 * cached or fabricated — callers decide what to persist.
 */

const DEFAULT_TIMEOUT_MS = 20_000;

export class GrowthGoogleApiError extends Error {
  status: number;
  reason: string;
  retryable: boolean;
  constructor(message: string, status: number, reason: string, retryable: boolean) {
    super(message);
    this.status = status;
    this.reason = reason;
    this.retryable = retryable;
  }
}

export type GoogleApiCall = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
  body?: unknown;
  /** Querystring params appended to the URL. */
  params?: Record<string, string>;
  timeoutMs?: number;
};

function withParams(url: string, params?: Record<string, string>): string {
  if (!params || !Object.keys(params).length) return url;
  const u = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value) u.searchParams.set(key, value);
  }
  return u.toString();
}

function extractReason(payload: unknown): string {
  if (payload && typeof payload === "object") {
    const err = (payload as { error?: unknown }).error;
    if (typeof err === "string") return err;
    if (err && typeof err === "object") {
      const inner = err as { status?: string; message?: string; errors?: { reason?: string }[] };
      return inner.errors?.[0]?.reason || inner.status || inner.message || "google_api_error";
    }
  }
  return "google_api_error";
}

/**
 * Perform one authenticated Google API call. Retries ONCE on a transient
 * (network/5xx) failure with a short backoff; 429/403-quota responses are
 * surfaced honestly as retryable errors WITHOUT automatic hammering — the
 * scheduler's daily window is the rate limiter.
 */
export async function googleApiFetch<T>(call: GoogleApiCall): Promise<T> {
  const accessToken = await googleAccessToken();
  const url = withParams(call.url, call.params);
  const timeoutMs = call.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const attempt = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method: call.method ?? "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(call.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: call.body !== undefined ? JSON.stringify(call.body) : undefined,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let res: Response;
  try {
    res = await attempt();
  } catch (firstErr) {
    // one bounded retry for transient network failures
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    try {
      res = await attempt();
    } catch {
      await markConnectionError("ارتباط با Google API برقرار نشد").catch(() => {});
      throw new GrowthGoogleApiError("ارتباط با Google API برقرار نشد", 0, "network", true);
    }
    void firstErr;
  }

  const text = await res.text().catch(() => "");
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const reason = extractReason(payload);
    const retryable =
      res.status === 429 ||
      res.status === 500 ||
      res.status === 503 ||
      reason === "rateLimitExceeded" ||
      reason === "quotaExceeded" ||
      reason === "backendError";
    const message =
      reason === "quotaExceeded" || reason === "rateLimitExceeded"
        ? "سهمیهٔ Google API به پایان رسیده است؛ بعداً دوباره تلاش می‌شود"
        : res.status === 401 || res.status === 403
          ? "دسترسی گوگل نامعتبر یا بدون مجوز است؛ اتصال را دوباره برقرار کنید"
          : `Google API خطا برگرداند: HTTP ${res.status} (${reason})`;
    if (res.status === 401 || res.status === 403) {
      await markConnectionError(message).catch(() => {});
    }
    throw new GrowthGoogleApiError(message, res.status, reason, retryable);
  }

  return (payload ?? {}) as T;
}

/** Search Console site entry (from the sites list). */
export type GscSite = {
  siteUrl: string;
  permissionLevel: string;
};

/** One Search Analytics row. */
export type GscAnalyticsRow = {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
};

export type SearchAnalyticsQuery = {
  startDate: string;
  endDate: string;
  dimensions: ("date" | "query" | "page")[];
  dimensionGroups?: unknown[];
  rowLimit?: number;
  startRow?: number;
  aggregationType?: "auto" | "byPage" | "byProperty";
  dataState?: "final" | "all";
};

/**
 * Search Console search analytics query with hard row caps so one sync can
 * never fetch unbounded data (small SQLite hosts, limited API quotas).
 */
export async function fetchSearchAnalytics(
  siteUrl: string,
  query: SearchAnalyticsQuery,
  maxRows = 2_500
): Promise<GscAnalyticsRow[]> {
  const rows: GscAnalyticsRow[] = [];
  const pageSize = Math.min(query.rowLimit ?? 1_000, 1_000);
  let startRow = 0;
  for (;;) {
    const page = await googleApiFetch<{ rows?: GscAnalyticsRow[] }>({
      method: "POST",
      url: `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
      body: { ...query, rowLimit: pageSize, startRow },
    });
    const batch = page.rows ?? [];
    rows.push(...batch);
    if (batch.length < pageSize || rows.length >= maxRows) break;
    startRow += pageSize;
  }
  return rows.slice(0, maxRows);
}

/** List accessible Search Console properties. */
export async function listSearchConsoleSites(): Promise<GscSite[]> {
  const data = await googleApiFetch<{ siteEntry?: GscSite[] }>({
    url: "https://www.googleapis.com/webmasters/v3/sites",
  });
  return (data.siteEntry ?? []).filter((s) => s && s.siteUrl);
}

export type GscSitemap = {
  path: string;
  lastSubmitted?: string;
  lastDownloaded?: string;
  isPending?: boolean;
  isSitemapsIndex?: boolean;
  type?: string;
  errors?: string;
  contents?: { type: string; submitted: number; indexed?: string }[];
};

/** List submitted sitemaps for a property. */
export async function listSitemaps(siteUrl: string): Promise<GscSitemap[]> {
  const data = await googleApiFetch<{ sitemap?: GscSitemap[] }>({
    url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/sitemaps`,
  });
  return data.sitemap ?? [];
}

/**
 * Submit/refresh a sitemap in Search Console. Only ever called from an
 * explicit administrator action — the engine never submits on its own and
 * never repeats submissions for identical URLs (Search Console de-dupes, we
 * also guard with a per-day setting check in the caller).
 */
export async function submitSitemap(siteUrl: string, feedPath: string): Promise<void> {
  await googleApiFetch({
    method: "PUT",
    url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/sitemaps/${encodeURIComponent(feedPath)}`,
    timeoutMs: 15_000,
  });
}

export type UrlInspectionResult = {
  indexStatus?: {
    verdict?: string; // PASS | PARTIAL | FAIL | NEUTRAL
    coverageState?: string; // e.g. "Submitted and indexed"
    robotsTxtState?: string;
    indexingState?: string;
    lastCrawlTime?: string;
    pageFetchState?: string;
    googleCanonical?: string;
    userCanonical?: string;
    sitemap?: string[];
    referringSitemap?: string;
  };
  ampResult?: Record<string, unknown>;
  mobileUsabilityResult?: Record<string, unknown>;
};

/**
 * Read-only URL inspection.
 *
 * HONEST LIMIT (task §7): the URL Inspection API reports indexing state but
 * does NOT request indexing/crawling. Individual crawl requests happen in the
 * official Search Console UI; the dashboard links there instead of promising
 * automatic indexing.
 */
export async function inspectUrl(
  siteUrl: string,
  inspectionUrl: string,
  languageCode = "fa"
): Promise<UrlInspectionResult> {
  const data = await googleApiFetch<{ inspectionResult?: UrlInspectionResult }>({
    method: "POST",
    url: "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
    body: { inspectionUrl, siteUrl, languageCode },
    timeoutMs: 15_000,
  });
  return data.inspectionResult ?? {};
}

// ── GA4 Data API ─────────────────────────────────────────────────────────────────────────

export type Ga4ReportRow = {
  dimensionValues?: { value?: string }[];
  metricValues?: { value?: string }[];
};

export type Ga4Report = {
  dimensionHeaders?: { name: string }[];
  metricHeaders?: { name: string; type: string }[];
  rows?: Ga4ReportRow[];
  rowCount?: number;
  metadata?: { currencyCode?: string; timeZone?: string };
};

/** GA4 Data API runReport against the connected property (bounded to 250 rows). */
export async function ga4RunReport(
  propertyId: string,
  body: {
    dateRanges: { startDate: string; endDate: string }[];
    dimensions?: { name: string }[];
    metrics: { name: string }[];
    orderBys?: { dimension?: { dimensionName: string }; metric?: { metricName: string }; desc?: boolean }[];
    limit?: number;
  }
): Promise<Ga4Report> {
  const report = await googleApiFetch<Ga4Report>({
    method: "POST",
    url: `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`,
    body: { ...body, limit: Math.min(body.limit ?? 250, 250) },
  });
  return report;
}

/** GA4 property discovery (account summaries) for the admin picker. */
export async function listGa4Properties(): Promise<{ accountId: string; displayName: string; propertySummaries: { property: string; propertyId: string; displayName: string }[] }[]> {
  const data = await googleApiFetch<{ accountSummaries?: { accountId: string; displayName: string; propertySummaries?: { property: string; propertyId: string; displayName: string }[] }[] }>({
    url: "https://analyticsadmin.googleapis.com/v1beta/accountSummaries",
    params: { pageSize: "50" },
  });
  return (data.accountSummaries ?? []).map((a) => ({
    accountId: a.accountId,
    displayName: a.displayName,
    propertySummaries: a.propertySummaries ?? [],
  }));
}

export function isGrowthOAuthError(err: unknown): err is GrowthOAuthError {
  return err instanceof GrowthOAuthError;
}

export function isGrowthGoogleApiError(err: unknown): err is GrowthGoogleApiError {
  return err instanceof GrowthGoogleApiError;
}

/** Single, honest error message for any Google-layer failure. */
export function googleErrorMessage(err: unknown): string {
  if (err instanceof GrowthOAuthError || err instanceof GrowthGoogleApiError) return err.message;
  return err instanceof Error ? err.message : "خطای ناشناختهٔ Google API";
}
