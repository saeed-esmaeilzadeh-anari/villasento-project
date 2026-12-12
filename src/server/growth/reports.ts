import { db } from "@/lib/db";
import { tehranDayKey } from "@/server/seo-autopilot/schedule";
import { isSearchConsoleReady, isAnalyticsReady, getGoogleConnection } from "./google-oauth";
import { ga4RunReport, googleErrorMessage } from "./google-api";
import { funnelStats } from "./conversion";
import { latestSyncSummary } from "./sync";

/**
 * Weekly growth report (task §9: weekly SEO reports).
 *
 * Every figure is REAL and labeled with its source:
 *  - internal funnel data (always available, from real DB rows),
 *  - Search Console metrics (only when synced — quoted from the stored
 *    snapshots, never recomputed or estimated),
 *  - GA4 metrics (only when the OAuth connection grants analytics.readonly
 *    and a property is selected; otherwise the section honestly reports
 *    "در دسترس نیست").
 * The report is stored in GrowthSyncRun (kind WEEKLY_REPORT, statsJson) and
 * rendered in the admin dashboard. Nothing is emailed or posted anywhere.
 */

export type WeeklyReportPayload = {
  generatedAt: string;
  tehranWeek: string;
  internal: {
    detailViews: number;
    contactClicks: number;
    searchUsed: number;
    formSuccess: number;
    listingRegisters: number;
    inquiries: number;
    visitRequests: number;
    bookings: number;
    days: number;
  } | null;
  searchConsole: {
    available: boolean;
    reason?: string;
    impressionsLast7?: number;
    clicksLast7?: number;
    trend?: string;
  };
  analytics4: {
    available: boolean;
    reason?: string;
    activeUsers7d?: number;
    sessions7d?: number;
    topPages?: { page: string; views: number }[];
  };
};

function tehranWeekKey(now: Date): string {
  // Week label: the Tehran Monday of this week (Iranian working week ends Friday).
  const dayKey = tehranDayKey(now);
  const asUtc = new Date(`${dayKey}T00:00:00.000Z`);
  const weekday = (asUtc.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(asUtc.getTime() - weekday * 24 * 60 * 60_000);
  return monday.toISOString().slice(0, 10);
}

async function ga4Section(): Promise<WeeklyReportPayload["analytics4"]> {
  if (!(await isAnalyticsReady())) {
    return { available: false, reason: "اتصال GA4 برقرار نیست (حوزهٔ analytics.readonly یا ملک انتخاب نشده است)" };
  }
  const conn = await getGoogleConnection();
  if (!conn?.analyticsPropertyId) {
    return { available: false, reason: "ملک GA4 انتخاب نشده است" };
  }
  try {
    const report = await ga4RunReport(conn.analyticsPropertyId, {
      dateRanges: [{ startDate: "7daysAgo", endDate: "yesterday" }],
      dimensions: [{ name: "pageTitle" }],
      metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }],
      orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
      limit: 8,
    });
    let activeUsers = 0;
    let sessions = 0;
    const topPages: { page: string; views: number }[] = [];
    for (const row of report.rows ?? []) {
      const metrics = (row.metricValues ?? []).map((m) => Number(m.value ?? 0));
      activeUsers += metrics[0] ?? 0;
      sessions += metrics[1] ?? 0;
      const page = row.dimensionValues?.[0]?.value ?? "(بدون عنوان)";
      topPages.push({ page, views: metrics[2] ?? 0 });
    }
    return { available: true, activeUsers7d: activeUsers, sessions7d: sessions, topPages };
  } catch (err) {
    return { available: false, reason: googleErrorMessage(err) };
  }
}

async function searchConsoleSection(): Promise<WeeklyReportPayload["searchConsole"]> {
  const summary = await latestSyncSummary();
  if (!summary) {
    const ready = await isSearchConsoleReady();
    return {
      available: false,
      reason: ready ? "هنوز همگام‌سازی Search Console انجام نشده است" : "اتصال Search Console برقرار نیست",
    };
  }
  const stats = summary.stats as Record<string, unknown>;
  const trend = (stats.trend ?? {}) as Record<string, number | string>;
  return {
    available: true,
    impressionsLast7: typeof trend.impressionsLast7 === "number" ? trend.impressionsLast7 : undefined,
    clicksLast7: typeof trend.clicksLast7 === "number" ? trend.clicksLast7 : undefined,
    trend: typeof trend.trend === "string" ? trend.trend : undefined,
  };
}

/** Build (or rebuild for the same Tehran week) the weekly report. */
export async function buildWeeklyReport(): Promise<{ payload: WeeklyReportPayload }> {
  // funnelStats only guards on role; the report runs server-side and reads
  // the same real aggregates the admin dashboard shows.
  const internal = await funnelStats({ role: "SUPER_ADMIN" }, 28)
    .then((r) => ({ ...r.totals, days: r.days }))
    .catch(() => null);

  const [sc, a4] = await Promise.all([searchConsoleSection(), ga4Section()]);
  const payload: WeeklyReportPayload = {
    generatedAt: new Date().toISOString(),
    tehranWeek: tehranWeekKey(new Date()),
    internal,
    searchConsole: sc,
    analytics4: a4,
  };
  return { payload };
}

/** Persist a weekly report run (scheduler or manual). */
export async function storeWeeklyReport(trigger: "SCHEDULED" | "MANUAL", idempotencyKey: string | null): Promise<{ status: string; errorMessage?: string }> {
  let runId: string | null = null;
  try {
    // Claim through the unique idempotencyKey (DB-level lease). A previous
    // FAILED run with the same key must not block this week's retry: it is
    // re-claimed through a compare-and-swap update (one racing process wins).
    let claimedId: string | null = null;
    const created = await db.growthSyncRun.create({
      data: { kind: "WEEKLY_REPORT", trigger, status: "RUNNING", idempotencyKey },
    }).catch((err: unknown) => {
      const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code?: unknown }).code) : "";
      if (code !== "P2002") throw err;
      return null;
    });
    if (created) {
      claimedId = created.id;
    } else if (idempotencyKey) {
      const existing = await db.growthSyncRun.findFirst({ where: { idempotencyKey } });
      if (existing && existing.status === "FAILED") {
        const reclaimed = await db.growthSyncRun.updateMany({
          where: { id: existing.id, kind: "WEEKLY_REPORT", status: "FAILED", idempotencyKey },
          data: {
            status: "RUNNING",
            trigger,
            startedAt: new Date(),
            completedAt: null,
            statsJson: "{}",
            errorMessage: null,
          },
        });
        if (reclaimed.count === 1) claimedId = existing.id;
      }
    }
    if (!claimedId) return { status: "SKIPPED", errorMessage: "گزارش این هفته قبلاً ساخته شده است" };
    runId = claimedId;
    const { payload } = await buildWeeklyReport();
    await db.growthSyncRun.update({
      where: { id: runId },
      data: { status: "SUCCESS", completedAt: new Date(), statsJson: JSON.stringify(payload) },
    });
    return { status: "SUCCESS" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "خطای نامشخص";
    if (runId) {
      await db.growthSyncRun.update({
        where: { id: runId },
        data: { status: "FAILED", completedAt: new Date(), errorMessage: message.slice(0, 500) },
      }).catch(() => {});
    }
    return { status: "FAILED", errorMessage: message };
  }
}

/** Latest weekly report for the dashboard. */
export async function latestWeeklyReport() {
  const run = await db.growthSyncRun.findFirst({
    where: { kind: "WEEKLY_REPORT", status: "SUCCESS" },
    orderBy: { startedAt: "desc" },
  }).catch(() => null);
  if (!run) return null;
  try {
    return { startedAt: run.startedAt, payload: JSON.parse(run.statsJson) as WeeklyReportPayload };
  } catch {
    return null;
  }
}
