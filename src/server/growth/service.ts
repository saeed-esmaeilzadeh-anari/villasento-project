import { db } from "@/lib/db";
import { isAdmin } from "@/server/services/properties";
import { ApiError, forbidden, badRequest, notFound } from "@/server/http";
import { missingGrowthPrismaCapabilities } from "./prisma-guard";
import { limitOrThrow } from "@/server/rateLimit";
import { tehranDayKey } from "@/server/seo-autopilot/schedule";
import type { SafeUser } from "@/server/session";
import { isGrowthAiAvailable } from "./ai";
import {
  googleConnectionView,
  saveGoogleClientCredentials,
  googleAuthorizeUrl,
  disconnectGoogle,
  isSearchConsoleReady,
  isAnalyticsReady,
  getGoogleConnection,
  GrowthOAuthError,
} from "./google-oauth";
import { listGa4Properties } from "./google-api";
import { runGscSync, latestSyncSummary } from "./sync";
import { funnelStats, topLandingPages } from "./conversion";
import {
  generateSeoSuggestions,
  applySuggestion,
  rejectSuggestion,
  dismissSuggestion,
} from "./seo-assistant";
import {
  generateContentDrafts,
  approveDraft,
  rejectDraft,
  publishDraft,
} from "./content";
import {
  createShareLink,
  listShareLinks,
  campaignStats,
  generateSocialPost,
  publishPostToChannel,
} from "./shares";
import {
  runIndexingCheck,
  gscSitemapStatus,
  submitSitemapToGsc,
  inspectSingleUrl,
  URL_INSPECTION_GUIDANCE,
} from "./indexing";
import { latestWeeklyReport, storeWeeklyReport } from "./reports";
import { getGrowthSchedulerStatus } from "./scheduler";
import {
  getGrowthSetting,
  setGrowthSetting,
  getGrowthSettingBoolean,
} from "./settings";

/**
 * Admin-facing service for the AI Growth Engine dashboard.
 * Every read/write first enforces the administrator role — same policy as the
 * existing admin services (no route-level shortcuts).
 */

async function requireAdmin(user: Pick<SafeUser, "role">) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");

  // A stale standalone Prisma Client can expose no Growth delegates at all.
  // Detect that before Promise.all produces an opaque TypeError/HTTP 500.
  const missing = missingGrowthPrismaCapabilities(db);
  if (missing.length) {
    throw new ApiError(
      503,
      "نسخه Prisma Client روی هاست شامل مدل‌های موتور رشد نیست (" +
        missing.join(", ") +
        "). بسته Standalone را با سورس فعلی دوباره بسازید، همه فایل‌های آن را جایگزین کنید و برنامه را Restart کنید.",
      "PRISMA_GROWTH_CLIENT_OUTDATED"
    );
  }
}

// ── Reads ────────────────────────────

export async function getGrowthDashboard(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  const boundedDays = 30;
  const [connection, scheduler, funnel, topPages, sync, weekly, shares, opportunities, suggestionRows, draftRows, indexingRuns, sitemapStatus] = await Promise.all([
    googleConnectionView(),
    getGrowthSchedulerStatus(),
    funnelStats(user, boundedDays).catch(() => null),
    topLandingPages(user, 8).catch(() => []),
    latestSyncSummary(),
    latestWeeklyReport(),
    campaignStats(user, boundedDays).catch(() => null),
    db.growthKeywordOpportunity.findMany({ orderBy: [{ status: "asc" }, { priority: "desc" }], take: 30 }).catch(() => []),
    db.growthAiSuggestion.findMany({ orderBy: { createdAt: "desc" }, take: 40 }).catch(() => []),
    db.growthContentDraft.findMany({ orderBy: { createdAt: "desc" }, take: 20 }).catch(() => []),
    db.growthSyncRun.findMany({ where: { kind: "INDEXING_CHECK" }, orderBy: { startedAt: "desc" }, take: 5 }).catch(() => []),
    gscSitemapStatus(user).catch(() => ({ connected: false, sitemaps: [], errors: [] })),
  ]);

  // Search Console overview: real stored snapshots only.
  // SITE rows are per-day totals — read only the rows INSIDE the last-30-day
  // window (date-based), so ancient table rows can never leak into the
  // «۳۰ روز اخیر» KPIs and the chart stays chronological.
  const siteRows = await db.growthSearchDaily.findMany({
    where: {
      dimension: "SITE",
      key: "",
      day: { gte: tehranDayKey(new Date(Date.now() - 30 * 86_400_000)) },
    },
    orderBy: { day: "asc" },
    take: 400,
  }).catch(() => []);

  // QUERY / PAGE rows are per-sync snapshots keyed by the sync end-day. Read
  // only the LATEST snapshot day of each dimension so stale queries/pages from
  // older syncs never resurface in the dashboard.
  const [topQueries, landingPagesRows] = await Promise.all([
    latestDimensionSnapshot("QUERY", 15),
    latestDimensionSnapshot("PAGE", 10),
  ]);

  const last30 = siteRows.slice(-30);
  const totals = last30.reduce(
    (acc, row) => ({
      impressions: acc.impressions + row.impressions,
      clicks: acc.clicks + row.clicks,
      weightedPosition: acc.weightedPosition + row.position * row.impressions,
      days: acc.days + 1,
    }),
    { impressions: 0, clicks: 0, weightedPosition: 0, days: 0 }
  );
  const gscAvailable = totals.days > 0;
  const searchConsole = {
    available: gscAvailable,
    last30Days: gscAvailable
      ? {
          impressions: totals.impressions,
          clicks: totals.clicks,
          ctr: totals.impressions > 0 ? totals.clicks / totals.impressions : 0,
          avgPosition: totals.impressions > 0 ? totals.weightedPosition / totals.impressions : 0,
          days: totals.days,
        }
      : null,
    daily: last30.map((row) => ({
      day: row.day,
      impressions: row.impressions,
      clicks: row.clicks,
    })),
    topQueries: gscAvailable
      ? topQueries.map((row) => ({
          query: row.key,
          impressions: row.impressions,
          clicks: row.clicks,
          ctr: row.ctr,
          position: row.position,
        }))
      : [],
    topLandingPages: gscAvailable
      ? landingPagesRows.map((row) => ({
          url: row.key,
          impressions: row.impressions,
          clicks: row.clicks,
          ctr: row.ctr,
          position: row.position,
        }))
      : [],
    note: gscAvailable
      ? "اعداد عیناً از Search Console ذخیره شده‌اند؛ هیچ عددی تخمین زده نشده است."
      : "برای نمایش داده‌های جست‌وجوی گوگل، اتصال Search Console و اجرای همگام‌سازی لازم است؛ تا آن زمان هیچ عددی نمایش داده نمی‌شود.",
  };

  const opportunityCount = await db.growthKeywordOpportunity.groupBy({ by: ["status"], _count: { _all: true } }).catch(() => [] as { status: string; _count: { _all: number } }[]);

  return {
    engine: {
      enabled: await getGrowthSettingBoolean("growthEngine.enabled", true),
      syncWindowTehran: await getGrowthSetting("growthEngine.syncWindowTehran"),
      weeklyReportWindowTehran: await getGrowthSetting("growthEngine.weeklyReportWindowTehran"),
      weeklyReportTehranWeekday: Number((await getGrowthSetting("growthEngine.weeklyReportTehranWeekday")).trim()) || 4,
      publishTelegramChatIdMasked: maskChatId(await getGrowthSetting("growthEngine.publish.telegramChatId")),
      publishBaleChatIdMasked: maskChatId(await getGrowthSetting("growthEngine.publish.baleChatId")),
    },
    connection,
    scheduler,
    funnel,
    topPages,
    searchConsole,
    latestSync: sync,
    weeklyReport: weekly,
    sitemapStatus,
    indexing: {
      recentRuns: indexingRuns.map((run) => ({
        id: run.id,
        startedAt: run.startedAt,
        status: run.status,
        stats: safeJson(run.statsJson),
      })),
    },
    opportunities: {
      items: opportunities,
      counts: Object.fromEntries(opportunityCount.map((c) => [c.status, c._count._all])),
    },
    suggestions: {
      items: suggestionRows,
      pending: suggestionRows.filter((s) => s.status === "PENDING").length,
      applied: suggestionRows.filter((s) => s.status === "APPLIED").length,
      failed: suggestionRows.filter((s) => s.status === "FAILED").length,
    },
    drafts: {
      items: draftRows,
      pending: draftRows.filter((d) => d.status === "DRAFT").length,
      published: draftRows.filter((d) => d.status === "PUBLISHED").length,
    },
    shares,
    dataSources: {
      aiEnhancement: isGrowthAiAvailable(),
      searchConsole: await isSearchConsoleReady(),
      analytics4: await isAnalyticsReady(),
      crawler: Boolean(process.env.NEXT_PUBLIC_SITE_URL?.trim()),
      ga4Script: Boolean(process.env.NEXT_PUBLIC_GOOGLE_ANALYTICS_ID?.trim()),
    },
    guidance: {
      urlInspection: URL_INSPECTION_GUIDANCE,
      honesty:
        "همهٔ اعداد این صفحه یا از Google APIs واقعی، یا از ردیف‌های واقعی دیتابیس ویلاسنتو می‌آیند. هیچ حجم جست‌وجو، رتبه یا بازدیدی تخمین زده نمی‌شود؛ داده‌های در دسترس نیست با برچسب «در دسترس نیست» نمایش داده می‌شوند.",
    },
  };
}

function safeJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Top rows of a dimension from its most recent snapshot day only. */
async function latestDimensionSnapshot(dimension: "QUERY" | "PAGE", take: number) {
  const latest = await db.growthSearchDaily.findFirst({
    where: { dimension },
    orderBy: { day: "desc" },
    select: { day: true },
  }).catch(() => null);
  if (!latest) return [];
  return db.growthSearchDaily.findMany({
    where: { dimension, day: latest.day },
    orderBy: { impressions: "desc" },
    take,
  }).catch(() => []);
}

function maskChatId(value: string): string {
  const clean = (value ?? "").trim();
  if (!clean) return "";
  return clean.slice(0, 3) + "•••" + clean.slice(-2);
}

// ── Connection & sync actions ────────────────────────────

export async function saveGoogleCredentialsAction(user: Pick<SafeUser, "role">, clientId: string, clientSecret: string) {
  await requireAdmin(user);
  await limitOrThrow("growth:save-credentials", 5, 10 * 60_000);
  await saveGoogleClientCredentials(clientId, clientSecret);
  return { saved: true };
}

export async function startGoogleConnect(user: Pick<SafeUser, "role" | "id">) {
  await requireAdmin(user);
  try {
    return { authorizeUrl: await googleAuthorizeUrl(user.id) };
  } catch (err) {
    if (err instanceof GrowthOAuthError) throw badRequest(err.message);
    throw err;
  }
}

export async function disconnectGoogleAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  await disconnectGoogle();
  return { disconnected: true };
}

export async function listGa4PropertiesAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  if (!(await isAnalyticsReady())) {
    throw badRequest("اتصال GA4 برقرار نیست؛ ابتدا اتصال گوگل با مجوز Analytics را کامل کنید");
  }
  return { accounts: await listGa4Properties() };
}

export async function selectGa4PropertyAction(user: Pick<SafeUser, "role">, propertyId: string, propertyName: string) {
  await requireAdmin(user);
  if (!/^(\d+)$/.test(propertyId.trim())) throw badRequest("شناسهٔ ملک GA4 باید عددی باشد");
  await db.growthGoogleConnection.updateMany({
    where: { provider: "GOOGLE" },
    data: { analyticsPropertyId: propertyId.trim(), analyticsPropertyName: propertyName.slice(0, 120) },
  });
  return { selected: propertyId.trim() };
}

export async function selectGscSiteAction(user: Pick<SafeUser, "role">, siteUrl: string) {
  await requireAdmin(user);
  const clean = siteUrl.trim();
  if (!clean.startsWith("sc-domain:") && !clean.startsWith("http")) throw badRequest("قالب ملک Search Console معتبر نیست");
  await db.growthGoogleConnection.updateMany({
    where: { provider: "GOOGLE" },
    data: { siteUrl: clean.slice(0, 200) },
  });
  return { selected: clean };
}

export async function syncNowAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  await limitOrThrow("growth:sync-now", 4, 60 * 60_000,
    "همگام‌سازی دستی حداکثر ۴ بار در ساعت ممکن است؛ همگام‌سازی خودکار روزانه نیز فعال است");
  const result = await runGscSync("MANUAL");
  return {
    status: result.status,
    stats: result.stats,
    errorMessage: result.errorMessage,
  };
}

// ── Keyword opportunity actions ────────────────────────────

export async function setOpportunityStatusAction(user: Pick<SafeUser, "role">, id: string, status: "ACCEPTED" | "DISMISSED" | "NEW") {
  await requireAdmin(user);
  const row = await db.growthKeywordOpportunity.findUnique({ where: { id } });
  if (!row) throw notFound("فرصت یافت نشد");
  return db.growthKeywordOpportunity.update({ where: { id }, data: { status } });
}

// ── SEO suggestion actions ────────────────────────────

export async function generateSuggestionsAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  await limitOrThrow("growth:gen-suggestions", 4, 60 * 60_000);
  return generateSeoSuggestions(user);
}

export async function applySuggestionAction(user: Pick<SafeUser, "role">, id: string) {
  await requireAdmin(user);
  await limitOrThrow("growth:apply-suggestion", 30, 10 * 60_000);
  return applySuggestion(user, id);
}

export async function rejectSuggestionAction(user: Pick<SafeUser, "role">, id: string) {
  await requireAdmin(user);
  return rejectSuggestion(user, id);
}

export async function dismissSuggestionAction(user: Pick<SafeUser, "role">, id: string) {
  await requireAdmin(user);
  return dismissSuggestion(user, id);
}

// ── Content draft actions ────────────────────────────

export async function generateDraftsAction(user: Pick<SafeUser, "role">, kind?: string, regionName?: string) {
  await requireAdmin(user);
  await limitOrThrow("growth:gen-drafts", 4, 60 * 60_000);
  const validKinds = ["LOCATION_LANDING", "BUYING_GUIDE", "RENTAL_GUIDE", "MARKET_INFO", "FAQ_SET"];
  return generateContentDrafts(user, {
    kind: kind && validKinds.includes(kind) ? (kind as never) : undefined,
    regionName: regionName?.trim().slice(0, 120) || undefined,
  });
}

export async function approveDraftAction(user: Pick<SafeUser, "role">, id: string) {
  await requireAdmin(user);
  return approveDraft(user, id);
}

export async function rejectDraftAction(user: Pick<SafeUser, "role">, id: string, note?: string) {
  await requireAdmin(user);
  return rejectDraft(user, id, note);
}

export async function publishDraftAction(user: Pick<SafeUser, "role">, id: string) {
  await requireAdmin(user);
  await limitOrThrow("growth:publish-draft", 6, 60 * 60_000);
  return publishDraft(user, id);
}

// ── Share / campaign actions ────────────────────────────

export async function createShareLinkAction(user: Pick<SafeUser, "role" | "id">, input: Parameters<typeof createShareLink>[1]) {
  await requireAdmin(user);
  await limitOrThrow("growth:create-share", 30, 10 * 60_000);
  const { link, shareUrl, finalUrl } = await createShareLink(user, input);
  return {
    id: link.id,
    code: link.code,
    shareUrl,
    finalUrl,
    channel: link.channel,
    label: link.label,
  };
}

export async function listShareLinksAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  return { items: await listShareLinks(user) };
}

export async function generateSocialPostAction(user: Pick<SafeUser, "id" | "role">, propertyId: string) {
  await requireAdmin(user);
  await limitOrThrow("growth:social-post", 20, 10 * 60_000);
  return generateSocialPost(user, propertyId);
}

export async function publishToChannelAction(user: Pick<SafeUser, "role">, provider: string, text: string) {
  await requireAdmin(user);
  await limitOrThrow("growth:publish-channel", 10, 10 * 60_000);
  return publishPostToChannel(user, { provider, text });
}

// ── Indexing actions ────────────────────────────

export async function indexingCheckAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  return runIndexingCheck(user);
}

export async function submitSitemapAction(user: Pick<SafeUser, "role">, feedPath?: string) {
  await requireAdmin(user);
  return submitSitemapToGsc(user, feedPath || "/sitemap.xml");
}

export async function inspectUrlAction(user: Pick<SafeUser, "role">, url: string) {
  await requireAdmin(user);
  return inspectSingleUrl(user, url);
}

// ── Settings & report actions ────────────────────────────

const EDITABLE_SETTINGS: { key: string; kind: "boolean" | "string" | "number" }[] = [
  { key: "growthEngine.enabled", kind: "boolean" },
  { key: "growthEngine.syncWindowTehran", kind: "string" },
  { key: "growthEngine.weeklyReportTehranWeekday", kind: "number" },
  { key: "growthEngine.weeklyReportWindowTehran", kind: "string" },
  { key: "growthEngine.syncDaysBack", kind: "number" },
  { key: "growthEngine.maxContentDraftsPerRun", kind: "number" },
  { key: "growthEngine.publish.telegramChatId", kind: "string" },
  { key: "growthEngine.publish.baleChatId", kind: "string" },
];

export async function updateGrowthSettingsAction(user: Pick<SafeUser, "role">, values: Record<string, string>) {
  await requireAdmin(user);
  const updates: Record<string, string> = {};
  for (const [key, raw] of Object.entries(values)) {
    const def = EDITABLE_SETTINGS.find((d) => d.key === key);
    if (!def) continue;
    const value = String(raw ?? "").trim().slice(0, 100);
    if (def.kind === "boolean") {
      updates[key] = value === "true" ? "true" : "false";
    } else if (def.kind === "number") {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0 || n > 500) throw badRequest(`مقدار ${key} باید عددی معتبر باشد`);
      // Weekday is a getUTCDay()-style index: 0=Sunday … 6=Saturday.
      if (key === "growthEngine.weeklyReportTehranWeekday" && n > 6) {
        throw badRequest("روز گزارش هفتگی باید عددی بین ۰ (یکشنبه) تا ۶ (شنبه) باشد");
      }
      updates[key] = String(n);
    } else if (def.kind === "string") {
      if (key.endsWith("WindowTehran") && !/^([01]?\d|2[0-3]):([0-5]\d)$/.test(value)) {
        throw badRequest("قالب پنجرهٔ زمانی باید HH:MM معتبر باشد (مثلاً 04:05)");
      }
      updates[key] = value;
    }
  }
  for (const [key, value] of Object.entries(updates)) {
    await setGrowthSetting(key, value);
  }
  return { updated: Object.keys(updates) };
}

export async function generateWeeklyReportAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  await limitOrThrow("growth:weekly-report", 2, 60 * 60_000);
  const result = await storeWeeklyReport("MANUAL", null);
  if (result.status === "FAILED") throw badRequest(result.errorMessage ?? "ساخت گزارش ناموفق بود");
  const report = await latestWeeklyReport();
  return { status: result.status, report };
}

export async function latestSyncAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  return { latest: await latestSyncSummary() };
}

export async function connectionDetailAction(user: Pick<SafeUser, "role">) {
  await requireAdmin(user);
  return { connection: await getGoogleConnection(), view: await googleConnectionView() };
}
