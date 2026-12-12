import { createHash } from "crypto";
import { db } from "@/lib/db";
import { tehranDayKey } from "@/server/seo-autopilot/schedule";
import { LANDINGS } from "@/lib/landings";
import { placeSlug } from "@/lib/placeSlug";
import { getGrowthSetting, getGrowthSettingNumber } from "./settings";
import {
  isSearchConsoleReady,
  getGoogleConnection,
  markConnectionError,
} from "./google-oauth";
import {
  fetchSearchAnalytics,
  listSearchConsoleSites,
  googleErrorMessage,
} from "./google-api";
import {
  classifyQueryIntent,
  matchAreaInQuery,
  suggestLandingFor,
  computeGscOpportunityPriority,
  computeInventoryOpportunityPriority,
  isUsableQuery,
  type LandingCandidate,
} from "./keywords";
import { growthAiExplainOpportunity } from "./ai";

/**
 * Search Console synchronization pipeline for the AI Growth Engine.
 *
 * Lease model (identical to the SEO Autopilot): a scheduled run claims a
 * unique idempotencyKey ("gsc-sync:<tehran-day>") through a unique SQLite
 * constraint — compare-and-swap, so duplicate execution across processes is
 * impossible; a manual run is rejected while another sync is active.
 *
 * Honesty: every number stored here comes verbatim from the Search Console
 * API. When the connection or quota is unavailable, the run FAILS with a
 * clear Persian message and nothing is fabricated.
 */

const LEASE_MINUTES = 45;
const MAX_SITE_DAY_ROWS = 400;
const MAX_QUERY_ROWS = 800;
const MAX_PAGE_ROWS = 500;
const AI_EXPLANATIONS_PER_RUN = 5;
const MAX_INVENTORY_OPPORTUNITIES = 10;
const STALE_RUN_AFTER_MS = 45 * 60 * 1000;

export type SyncTrigger = "SCHEDULED" | "MANUAL" | "BOOTSTRAP";

export type SyncResult = {
  runId: string;
  status: "SUCCESS" | "FAILED";
  stats: Record<string, unknown>;
  errorMessage?: string;
};

function queryDedupeKey(query: string): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");
  const hash = createHash("sha256").update(normalized).digest("hex").slice(0, 24);
  return `gsc:${hash}`;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60_000);
}

async function growthEnabled(): Promise<boolean> {
  const raw = (await getGrowthSetting("growthEngine.enabled")).trim().toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "off";
}

/**
 * Claim the sync lease. Scheduled runs use the per-day unique key (CAS);
 * manual runs are refused while another sync is active (45-minute lease).
 *
 * The unique idempotencyKey doubles as the daily lease. A previous FAILED or
 * stale-RUNNING row for the same key must NOT block a retry: the row is
 * re-claimed through a compare-and-swap update (only one racing process wins
 * the CAS), while a genuinely RUNNING lease or an already-successful day is
 * respected and skipped.
 */
async function claimRun(
  kind: string,
  trigger: SyncTrigger,
  idempotencyKey: string | null
): Promise<{ claimed: true; id: string } | { claimed: false; reason: string }> {
  try {
    const row = await db.growthSyncRun.create({
      data: { kind, trigger, status: "RUNNING", idempotencyKey },
    });
    return { claimed: true, id: row.id };
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code?: unknown }).code) : "";
    if (code !== "P2002") throw err;
  }

  // The per-day key is already taken. Decide honestly whether it may be retried.
  const existing = idempotencyKey
    ? await db.growthSyncRun.findFirst({ where: { idempotencyKey } })
    : null;
  if (!existing) return { claimed: false, reason: "یک اجرای دیگر در جریان است" };

  if (existing.status === "SUCCESS") {
    return { claimed: false, reason: "امروز یک همگام‌سازی زمان‌بندی‌شده قبلاً انجام شده است" };
  }
  if (existing.status === "RUNNING") {
    const ageMs = Date.now() - existing.startedAt.getTime();
    if (ageMs < STALE_RUN_AFTER_MS) {
      return { claimed: false, reason: "یک همگام‌سازی دیگر در جریان است؛ چند دقیقه بعد دوباره تلاش کنید" };
    }
    // Stale RUNNING lease (crashed process) — reclaim it atomically.
  }

  // FAILED (retryable) or stale RUNNING: compare-and-swap re-claim.
  const reclaimed = await db.growthSyncRun.updateMany({
    where: {
      id: existing.id,
      kind,
      status: existing.status,
      idempotencyKey: idempotencyKey ?? null,
    },
    data: {
      status: "RUNNING",
      trigger,
      startedAt: new Date(),
      completedAt: null,
      statsJson: "{}",
      errorMessage: null,
    },
  });
  if (reclaimed.count === 1) return { claimed: true, id: existing.id };
  return { claimed: false, reason: "یک همگام‌سازی دیگر در جریان است؛ چند دقیقه بعد دوباره تلاش کنید" };
}

async function activeSyncExists(): Promise<boolean> {
  const running = await db.growthSyncRun.findFirst({
    where: { kind: "GSC_SYNC", status: "RUNNING" },
    orderBy: { startedAt: "desc" },
  });
  if (!running) return false;
  const ageMs = Date.now() - running.startedAt.getTime();
  return ageMs < LEASE_MINUTES * 60_000;
}

/** Pick the property matching the configured site origin (first connect). */
export async function resolveSiteUrl(): Promise<string | null> {
  const conn = await getGoogleConnection();
  if (conn?.siteUrl) return conn.siteUrl;
  let sites: { siteUrl: string; permissionLevel: string }[] = [];
  try {
    sites = await listSearchConsoleSites();
  } catch (err) {
    await markConnectionError(googleErrorMessage(err)).catch(() => {});
    return null;
  }
  const origin = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "").toLowerCase();
  const host = origin.replace(/^https?:\/\//, "");
  const candidates = [
    `sc-domain:${host.replace(/^www\./, "")}`,
    origin + "/",
  ];
  for (const candidate of candidates) {
    const hit = sites.find(
      (s) => s.siteUrl.toLowerCase() === candidate.toLowerCase()
    );
    if (hit && /siteOwner|siteFullUser|siteRestrictedUser/.test(hit.permissionLevel)) {
      await db.growthGoogleConnection.updateMany({
        where: { provider: "GOOGLE" },
        data: { siteUrl: hit.siteUrl, sitePermissionLevel: hit.permissionLevel },
      });
      return hit.siteUrl;
    }
  }
  // Fall back to any owned property containing the host name.
  const loose = sites.find(
    (s) =>
      /siteOwner|siteFullUser|siteRestrictedUser/.test(s.permissionLevel) &&
      s.siteUrl.toLowerCase().includes(host.replace(/^www\./, ""))
  );
  if (loose) {
    await db.growthGoogleConnection.updateMany({
      where: { provider: "GOOGLE" },
      data: { siteUrl: loose.siteUrl, sitePermissionLevel: loose.permissionLevel },
    });
    return loose.siteUrl;
  }
  return null;
}

async function persistRows(rows: {
  day: string;
  dimension: "SITE" | "QUERY" | "PAGE";
  key: string;
  impressions: number;
  clicks: number;
  ctr: number;
  position: number;
}[]): Promise<number> {
  let written = 0;
  // Per-row upserts keep every SQLite write window short (single-connection
  // cPanel hosts share the DB with the live site). Only SUCCESSFUL upserts
  // are counted so the run's rowsWritten stat stays honest.
  for (const row of rows) {
    const ok = await db.growthSearchDaily.upsert({
      where: {
        day_dimension_key: {
          day: row.day,
          dimension: row.dimension,
          key: row.key,
        },
      },
      create: row,
      update: {
        impressions: row.impressions,
        clicks: row.clicks,
        ctr: row.ctr,
        position: row.position,
        fetchedAt: new Date(),
      },
    }).then(() => true).catch(() => false);
    if (ok) written += 1;
  }
  return written;
}

type GscRow = { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number };

/** Build landing candidates from REAL pages only (landings + region + city). */
export async function buildLandingCandidates(): Promise<LandingCandidate[]> {
  const candidates: LandingCandidate[] = LANDINGS.map((l) => ({
    href: `/l/${l.slug}`,
    tt: l.tt,
    types: l.types,
    areas: l.cities ?? [],
  }));
  const regions = await db.region.findMany({
    where: { isActive: true, type: { in: ["AREA", "CITY", "NEIGHBORHOOD"] } },
    select: { name: true, nameEn: true, altNames: true },
    take: 300,
  }).catch(() => []);
  for (const r of regions) {
    if (!r.nameEn) continue;
    const alt = (r.altNames ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    candidates.push({ href: `/region/${r.nameEn}`, tt: [], types: [], areas: [r.name, ...alt] });
  }
  const cities = await db.city.findMany({ select: { name: true }, take: 200 }).catch(() => []);
  for (const c of cities) {
    const slug = placeSlug(c.name);
    if (!slug) continue;
    candidates.push({ href: `/city/${slug}`, tt: [], types: [], areas: [c.name] });
  }
  return candidates;
}

/** Count real published listings per region name (honest inventory signal). */
async function publishedCountByRegion(): Promise<Map<string, number>> {
  const grouped = await db.property.groupBy({
    by: ["regionId"],
    where: { status: "PUBLISHED", regionId: { not: null } },
    _count: { _all: true },
  }).catch(() => [] as { regionId: string | null; _count: { _all: number } }[]);
  const ids = grouped.map((g) => g.regionId).filter((id): id is string => Boolean(id));
  const regions = ids.length
    ? await db.region.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, nameEn: true },
      }).catch(() => [])
    : [];
  const nameById = new Map(regions.map((r) => [r.id, r.name]));
  const out = new Map<string, number>();
  for (const g of grouped) {
    if (!g.regionId) continue;
    const name = nameById.get(g.regionId);
    if (name) out.set(name, g._count._all);
  }
  return out;
}

function landingCoversArea(candidates: LandingCandidate[], area: string): boolean {
  return candidates.some((c) => (c.areas ?? []).includes(area));
}

/** Create/refresh keyword opportunities from REAL GSC query rows. */
async function buildOpportunitiesFromGsc(
  rows: GscRow[],
  candidates: LandingCandidate[],
  areaNames: string[]
): Promise<{ created: number; updated: number; aiEnhanced: number }> {
  let created = 0;
  let updated = 0;
  let aiEnhanced = 0;
  const pendingAi: { dedupeKey: string; metricsText: string; landing: string; query: string; area: string; intent: string }[] = [];

  for (const row of rows) {
    const query = (row.keys?.[0] ?? "").trim();
    if (!isUsableQuery(query)) continue;
    const impressions = Math.round(row.impressions ?? 0);
    const clicks = Math.round(row.clicks ?? 0);
    const ctr = impressions > 0 ? clicks / impressions : 0;
    const position = row.position ?? null;
    const { priority, explanation } = computeGscOpportunityPriority({
      impressions,
      clicks,
      ctr,
      position,
    });
    const intent = classifyQueryIntent(query);
    const area = matchAreaInQuery(query, areaNames);
    const landing = suggestLandingFor(intent, area, candidates);
    const dedupeKey = queryDedupeKey(query);

    const existing = await db.growthKeywordOpportunity.findUnique({ where: { dedupeKey } });
    const data = {
      source: "GSC",
      query: query.slice(0, 200),
      area,
      intent,
      impressions,
      clicks,
      ctr,
      position,
      suggestedLanding: landing,
      rationale: explanation,
      priority,
      priorityExplanation: explanation,
      aiEnhanced: existing?.aiEnhanced ?? false,
    };
    if (!existing) {
      await db.growthKeywordOpportunity.create({ data: { dedupeKey, ...data } });
      created += 1;
      pendingAi.push({ dedupeKey, metricsText: explanation, landing, query, area, intent });
    } else {
      await db.growthKeywordOpportunity.update({ where: { dedupeKey }, data });
      updated += 1;
    }
  }

  // Bounded AI explanations for the highest-priority NEW rows only.
  if (pendingAi.length) {
    const top = await db.growthKeywordOpportunity.findMany({
      where: { dedupeKey: { in: pendingAi.map((p) => p.dedupeKey) }, aiExplanation: null },
      orderBy: { priority: "desc" },
      take: AI_EXPLANATIONS_PER_RUN,
    });
    for (const row of top) {
      const explanation = await growthAiExplainOpportunity({
        query: row.query,
        intent: row.intent,
        area: row.area,
        metricsText: row.priorityExplanation,
        suggestedLanding: row.suggestedLanding,
      });
      if (explanation) {
        await db.growthKeywordOpportunity.update({
          where: { id: row.id },
          data: { aiExplanation: explanation, aiEnhanced: true },
        }).catch(() => {});
        aiEnhanced += 1;
      }
    }
  }
  return { created, updated, aiEnhanced };
}

/** Inventory-backed opportunities: real listings, no landing coverage yet. */
async function buildInventoryOpportunities(
  candidates: LandingCandidate[]
): Promise<number> {
  const counts = await publishedCountByRegion();
  const usable = [...counts.entries()]
    .filter(([area, count]) => count >= 3 && !landingCoversArea(candidates, area))
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_INVENTORY_OPPORTUNITIES);
  let created = 0;
  for (const [area, count] of usable) {
    const dedupeKey = `inv:${createHash("sha256").update(area).digest("hex").slice(0, 20)}`;
    const existing = await db.growthKeywordOpportunity.findUnique({ where: { dedupeKey } });
    if (existing) continue;
    const landing = candidates.find(
      (c) => (c.areas ?? []).includes(area) && c.href.startsWith("/region/")
    )?.href ?? "";
    const { priority, explanation } = computeInventoryOpportunityPriority({
      publishedCount: count,
      areaName: area,
      intent: "",
      hasLanding: Boolean(landing),
    });
    await db.growthKeywordOpportunity.create({
      data: {
        dedupeKey,
        source: "INVENTORY",
        query: "",
        area,
        intent: "",
        impressions: null,
        clicks: null,
        ctr: null,
        position: null,
        suggestedLanding: landing,
        rationale: explanation,
        priority,
        priorityExplanation: explanation,
      },
    }).catch(() => {});
    created += 1;
  }
  return created;
}

async function detectDecliningPerformance(): Promise<Record<string, number | string>> {
  const siteRows = await db.growthSearchDaily.findMany({
    where: { dimension: "SITE", key: "" },
    orderBy: { day: "desc" },
    take: 14,
  }).catch(() => []);
  if (siteRows.length < 8) return { trend: "INSUFFICIENT_DATA" };
  const last7 = siteRows.slice(0, 7);
  const prev7 = siteRows.slice(7, 14);
  const sum = (rows: typeof siteRows, field: "impressions" | "clicks") =>
    rows.reduce((acc, r) => acc + (r[field] ?? 0), 0);
  const imp7 = sum(last7, "impressions");
  const impPrev = sum(prev7, "impressions");
  const clk7 = sum(last7, "clicks");
  const clkPrev = sum(prev7, "clicks");
  const trend =
    impPrev === 0 ? "NEW_DATA" : imp7 < impPrev * 0.8 ? "DECLINING" : imp7 > impPrev * 1.2 ? "GROWING" : "STABLE";
  return { impressionsLast7: imp7, impressionsPrev7: impPrev, clicksLast7: clk7, clicksPrev7: clkPrev, trend };
}

/**
 * Run one full Search Console sync.
 * Manual runs are additionally rejected while another sync holds the lease.
 */
export async function runGscSync(trigger: SyncTrigger): Promise<SyncResult> {
  const dayKey = tehranDayKey(new Date());
  const idempotencyKey = trigger === "SCHEDULED" ? `gsc-sync:${dayKey}` : null;

  if (trigger === "MANUAL" && (await activeSyncExists())) {
    throw Object.assign(new Error("یک همگام‌سازی دیگر در جریان است؛ چند دقیقه بعد دوباره تلاش کنید"), { status: 429 });
  }

  const claim = await claimRun("GSC_SYNC", trigger, idempotencyKey);
  if (!claim.claimed) {
    return { runId: "", status: "SUCCESS", stats: { skipped: true, reason: claim.reason } };
  }
  const runId = claim.id;

  const finish = async (status: "SUCCESS" | "FAILED", stats: Record<string, unknown>, errorMessage?: string) => {
    await db.growthSyncRun.update({
      where: { id: runId },
      data: { status, completedAt: new Date(), statsJson: JSON.stringify(stats), errorMessage: errorMessage?.slice(0, 500) ?? null },
    }).catch(() => {});
    return { runId, status, stats, errorMessage };
  };

  try {
    if (!(await growthEnabled())) {
      return await finish("FAILED", { skipped: true }, "موتور رشد در تنظیمات غیرفعال است");
    }
    if (!(await isSearchConsoleReady())) {
      return await finish("FAILED", { skipped: true, reason: "GSC_NOT_CONNECTED" },
        "اتصال Search Console برقرار نیست؛ هیچ داده‌ای ساخته یا تخمین زده نمی‌شود");
    }

    const siteUrl = await resolveSiteUrl();
    if (!siteUrl) {
      return await finish("FAILED", { skipped: true, reason: "NO_PROPERTY" },
        "هیچ ملک Search Console با دسترسی کافی برای این دامنه پیدا نشد");
    }

    const conn = await getGoogleConnection();
    const initial = !conn?.lastSyncAt;
    const daysBack = initial
      ? Math.min(await getGrowthSettingNumber("growthEngine.syncDaysBack", 90), 90)
      : Math.min(await getGrowthSettingNumber("growthEngine.syncDaysBack", 90), 14);
    const endDate = daysAgo(2); // Search Console data lags a couple of days
    const startDate = daysAgo(2 + daysBack - 1);
    const start = isoDay(startDate);
    const end = isoDay(endDate);

    let written = 0;

    // 1) per-day site totals (trend + dashboard charts)
    const dateRows = await fetchSearchAnalytics(
      siteUrl,
      { startDate: start, endDate: end, dimensions: ["date"] },
      MAX_SITE_DAY_ROWS
    );
    written += await persistRows(
      dateRows.map((r) => ({
        day: r.keys?.[0] ?? end,
        dimension: "SITE" as const,
        key: "",
        impressions: Math.round(r.impressions ?? 0),
        clicks: Math.round(r.clicks ?? 0),
        ctr: r.ctr ?? 0,
        position: r.position ?? 0,
      }))
    );

    // 2) query rows (aggregated over the range; stored under the end day)
    const queryRows = await fetchSearchAnalytics(
      siteUrl,
      { startDate: start, endDate: end, dimensions: ["query"] },
      MAX_QUERY_ROWS
    );
    written += await persistRows(
      queryRows
        .filter((r) => isUsableQuery(r.keys?.[0] ?? ""))
        .map((r) => ({
          day: end,
          dimension: "QUERY" as const,
          key: (r.keys?.[0] ?? "").trim().slice(0, 200),
          impressions: Math.round(r.impressions ?? 0),
          clicks: Math.round(r.clicks ?? 0),
          ctr: r.ctr ?? 0,
          position: r.position ?? 0,
        }))
    );

    // 3) landing-page rows
    const pageRows = await fetchSearchAnalytics(
      siteUrl,
      { startDate: start, endDate: end, dimensions: ["page"] },
      MAX_PAGE_ROWS
    );
    written += await persistRows(
      pageRows.map((r) => ({
        day: end,
        dimension: "PAGE" as const,
        key: (r.keys?.[0] ?? "").trim().slice(0, 500),
        impressions: Math.round(r.impressions ?? 0),
        clicks: Math.round(r.clicks ?? 0),
        ctr: r.ctr ?? 0,
        position: r.position ?? 0,
      }))
    );

    // 4) keyword opportunities from the real queries
    const candidates = await buildLandingCandidates();
    const areaNames = [...new Set(candidates.flatMap((c) => c.areas ?? []))];
    const opps = await buildOpportunitiesFromGsc(queryRows, candidates, areaNames);
    const invCreated = await buildInventoryOpportunities(candidates);

    // 5) honest trend detection from the stored SITE rows
    const trend = await detectDecliningPerformance();

    await db.growthGoogleConnection.updateMany({
      where: { provider: "GOOGLE" },
      data: { lastSyncAt: new Date(), lastSyncError: null, lastSyncErrorAt: null },
    });

    return await finish("SUCCESS", {
      siteUrl,
      range: { start, end, daysBack },
      rowsWritten: written,
      siteDayRows: dateRows.length,
      queryRows: queryRows.length,
      pageRows: pageRows.length,
      opportunities: opps,
      inventoryOpportunitiesCreated: invCreated,
      trend,
      aiExplanationCount: opps.aiEnhanced,
    });
  } catch (err) {
    const message = googleErrorMessage(err);
    await markConnectionError(message).catch(() => {});
    return await finish("FAILED", {}, message);
  }
}

/** Latest successful sync summary (dashboard). */
export async function latestSyncSummary() {
  const run = await db.growthSyncRun.findFirst({
    where: { kind: "GSC_SYNC", status: "SUCCESS" },
    orderBy: { startedAt: "desc" },
  }).catch(() => null);
  if (!run) return null;
  let stats: Record<string, unknown> = {};
  try {
    stats = JSON.parse(run.statsJson) as Record<string, unknown>;
  } catch { /* keep empty */ }
  return {
    id: run.id,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    stats,
  };
}
