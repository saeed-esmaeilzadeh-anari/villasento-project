import assert from "node:assert/strict";
import { db } from "../src/lib/db.ts";
import { tehranDayKey } from "../src/server/seo-autopilot/schedule.ts";
import { auditSeoHtmlPage } from "../src/server/seo-autopilot/html-audit.ts";
import { runGscSync } from "../src/server/growth/sync.ts";
import { storeWeeklyReport } from "../src/server/growth/reports.ts";
import { runGrowthSchedulerTick } from "../src/server/growth/scheduler.ts";
import { getGrowthDashboard, updateGrowthSettingsAction } from "../src/server/growth/service.ts";
import { funnelStats } from "../src/server/growth/conversion.ts";
import {
  deterministicBody,
  containsForbiddenClaim,
} from "../src/server/growth/content.ts";
import {
  isAccessTokenUsable,
  resetAccessTokenCacheForTests,
} from "../src/server/growth/google-oauth.ts";

process.env.ASSISTANT_AI_DISABLED = "true"; // deterministic tests — never call AI

const ADMIN = { role: "SUPER_ADMIN" };

resetAccessTokenCacheForTests();

// ── 1) Access-token cache decision (Google OAuth burst safety) ──
assert.equal(isAccessTokenUsable(null, Date.now()), false, "empty cache must not be usable");
assert.equal(
  isAccessTokenUsable({ token: "t", expiresAt: Date.now() + 60_000 }, Date.now()),
  true,
  "fresh cached token must be reused"
);
assert.equal(
  isAccessTokenUsable({ token: "t", expiresAt: Date.now() + 10_000 }, Date.now()),
  false,
  "token inside the 30s expiry margin must be re-minted"
);
console.log("✓ access-token cache reuses fresh tokens and re-mints inside the expiry margin");

// ── 2) HTML audit: metadata/content findings only for 2xx content pages ──
const pageBase = {
  url: "https://www.vilasento.ir/property/villa-sample",
  siteOrigin: "https://www.vilasento.ir",
  sitemapListed: true,
};
const completeHtml =
  '<title>عنوان کامل صفحه</title>' +
  '<meta name="description" content="توضیح معتبر و کامل برای صفحه نمونه ویلاسنتو">' +
  '<link rel="canonical" href="https://www.vilasento.ir/property/villa-sample">' +
  '<meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="i">' +
  "<h1>عنوان اصلی</h1>";

const okPage = auditSeoHtmlPage({ ...pageBase, status: 200, html: completeHtml });
assert.equal(okPage.findings.length, 0, "complete 200 page must stay clean");

const notFound = auditSeoHtmlPage({ ...pageBase, status: 404, html: completeHtml });
assert.deepEqual(
  notFound.findings.map((f) => f.ruleId),
  ["http.error"],
  "404 page must produce ONLY the http.error finding, not a flood of missing-metadata findings"
);

const redirectPage = auditSeoHtmlPage({ ...pageBase, status: 301, html: completeHtml });
assert.deepEqual(
  redirectPage.findings.map((f) => f.ruleId),
  ["http.redirect"],
  "redirect responses must produce ONLY the http.redirect finding"
);

const bare404 = auditSeoHtmlPage({ ...pageBase, status: 500, html: "<html><body>خطا</body></html>" });
assert.deepEqual(bare404.findings.map((f) => f.ruleId), ["http.error"]);

// A 200 page that really misses everything must still report ALL content rules.
const missingAll = auditSeoHtmlPage({
  ...pageBase,
  status: 200,
  html: '<html><head><meta name="robots" content="noindex"></head><body><img src="/x.webp" alt=""></body></html>',
});
const missingRules = new Set(missingAll.findings.map((f) => f.ruleId));
for (const rule of [
  "metadata.title.missing",
  "metadata.description.missing",
  "canonical.missing",
  "indexability.noindex_in_sitemap",
  "content.h1.missing",
  "images.alt.missing",
]) {
  assert.equal(missingRules.has(rule), true, `a 200 page must still report: ${rule}`);
}
console.log("✓ html audit scopes metadata/canonical/content rules to 2xx pages");

// ── 3) Content drafts: deterministic bodies must be publishable (guard collision) ──
const snap = {
  publishedCount: 12,
  byType: [{ type: "VILLA", count: 8 }, { type: "GARDEN_VILLA", count: 4 }],
  byTt: [{ tt: "SALE", count: 7 }, { tt: "RENT", count: 5 }],
  generatedAt: "2026-12-10",
};
for (const kind of ["LOCATION_LANDING", "BUYING_GUIDE", "RENTAL_GUIDE", "MARKET_INFO", "FAQ_SET"]) {
  const body = deterministicBody(kind, "جاده سنتو", snap);
  assert.equal(
    containsForbiddenClaim(body),
    false,
    `${kind}: deterministic body must never trip the engine's own forbidden-claim guard (otherwise it can never be published)`
  );
  assert.ok(body.length >= 200, `${kind}: deterministic body must survive the 200-char AI-fallback threshold`);
}
assert.equal(containsForbiddenClaim("میانگین قیمت بازار ۱۲ است"), true, "the guard itself must still catch real violations");
assert.equal(containsForbiddenClaim("نتیجه را تضمین می‌کنیم"), true, "the guard itself must still catch rank guarantees");
console.log("✓ deterministic content bodies are claim-free and publishable");

// ── 4) Sync lease: FAILED scheduled run must be re-claimable (honest retry) ──
const syncKey = `gsc-sync:${tehranDayKey(new Date())}`;
await db.growthSyncRun.deleteMany({ where: { idempotencyKey: syncKey } });

const failedRow = await db.growthSyncRun.create({
  data: { kind: "GSC_SYNC", trigger: "SCHEDULED", status: "FAILED", idempotencyKey: syncKey, errorMessage: "old failure" },
});

const retried = await runGscSync("SCHEDULED");
// No Search Console connection in the test environment → the re-claimed run
// honestly FAILS again, but crucially it RE-USES the same row instead of
// reporting a fake success/skip.
assert.equal(retried.status, "FAILED", "a FAILED scheduled lease must be re-claimable and re-attempted");
assert.equal(retried.runId, failedRow.id, "the retry must reuse the existing per-day run row (CAS re-claim)");
assert.match(String(retried.errorMessage ?? ""), /Search Console/);
const rowsForKey = await db.growthSyncRun.findMany({ where: { idempotencyKey: syncKey } });
assert.equal(rowsForKey.length, 1, "no duplicate rows may be created for the same day key");
assert.equal(rowsForKey[0].status, "FAILED");

// A SUCCESS row for the same key is respected (already done today).
await db.growthSyncRun.update({ where: { id: failedRow.id }, data: { status: "SUCCESS", statsJson: "{}" } });
const doneAlready = await runGscSync("SCHEDULED");
assert.equal(doneAlready.status, "SUCCESS");
assert.equal(doneAlready.stats.skipped, true);

// A fresh RUNNING lease (another process) is respected too.
await db.growthSyncRun.update({
  where: { id: failedRow.id },
  data: { status: "RUNNING", startedAt: new Date(), completedAt: null, errorMessage: null },
});
const busy = await runGscSync("SCHEDULED");
assert.equal(busy.stats.skipped, true);

await db.growthSyncRun.deleteMany({ where: { idempotencyKey: syncKey } });
console.log("✓ scheduled sync lease: FAILED retryable via CAS, RUNNING/SUCCESS respected");

// ── 5) Growth scheduler: attempts are counted, backoff and exhaustion work ──
await db.systemSetting.deleteMany({ where: { key: "growthEngine.schedulerState" } });
await db.systemSetting.deleteMany({ where: { key: { in: [
  "growthEngine.enabled", "growthEngine.schedulerDisabled",
  "growthEngine.syncWindowTehran", "growthEngine.weeklyReportWindowTehran",
  "growthEngine.weeklyReportTehranWeekday",
] } } });

const noReport = async () => ({ status: "SUCCESS" }); // keep the report path hermetic
let syncCalls = 0;
const failingSync = async () => {
  syncCalls += 1;
  return { runId: "r" + syncCalls, status: "FAILED", stats: {}, errorMessage: "boom" };
};

// 09:30 Tehran on Monday 2026-06-15 — after the 04:05 window, not a report day.
const baseNow = new Date("2026-06-15T06:00:00.000Z");

const tick1 = await runGrowthSchedulerTick({ now: baseNow, runSync: failingSync, storeReport: noReport });
assert.equal(tick1.action, "SYNC_RUN");
let state = JSON.parse((await db.systemSetting.findUnique({ where: { key: "growthEngine.schedulerState" } })).value);
assert.equal(state.attempts, 1, "the first attempt must be counted");
assert.equal(state.status, "FAILED");
assert.equal(state.lastError, "boom");

const tick2 = await runGrowthSchedulerTick({ now: baseNow, runSync: failingSync, storeReport: noReport });
assert.equal(tick2.action, "BACKOFF", "a retry inside the 30-minute backoff window must wait");
assert.equal(syncCalls, 1);

const tick3 = await runGrowthSchedulerTick({ now: new Date(baseNow.getTime() + 31 * 60_000), runSync: failingSync, storeReport: noReport });
assert.equal(tick3.action, "SYNC_RUN");
state = JSON.parse((await db.systemSetting.findUnique({ where: { key: "growthEngine.schedulerState" } })).value);
assert.equal(state.attempts, 2);

const tick4 = await runGrowthSchedulerTick({ now: new Date(baseNow.getTime() + 62 * 60_000), runSync: failingSync, storeReport: noReport });
assert.equal(tick4.action, "SYNC_RUN");
state = JSON.parse((await db.systemSetting.findUnique({ where: { key: "growthEngine.schedulerState" } })).value);
assert.equal(state.attempts, 3);

const tick5 = await runGrowthSchedulerTick({ now: new Date(baseNow.getTime() + 93 * 60_000), runSync: failingSync, storeReport: noReport });
assert.equal(tick5.action, "ATTEMPTS_EXHAUSTED", "after 3 attempts the day must be exhausted");
assert.equal(syncCalls, 3);

// Next Tehran day → attempts reset, a successful sync clears the failure.
const nextDay = new Date(baseNow.getTime() + 24 * 60 * 60_000 + 31 * 60_000);
const tick6 = await runGrowthSchedulerTick({
  now: nextDay,
  runSync: async () => ({ runId: "ok", status: "SUCCESS", stats: { rowsWritten: 3 } }),
  storeReport: noReport,
});
assert.equal(tick6.action, "SYNC_RUN");
state = JSON.parse((await db.systemSetting.findUnique({ where: { key: "growthEngine.schedulerState" } })).value);
assert.equal(state.attempts, 0, "a successful sync must reset the attempt ledger");
assert.equal(state.status, "WAITING");

await db.systemSetting.deleteMany({ where: { key: "growthEngine.schedulerState" } });
console.log("✓ growth scheduler counts attempts, honours backoff and daily exhaustion");

// ── 6) Weekly report lease: FAILED run is re-claimed for this week's retry ──
const weeklyKey = `weekly-report:test-${Date.now()}`;
await db.growthSyncRun.deleteMany({ where: { idempotencyKey: weeklyKey } });

const failedReport = await db.growthSyncRun.create({
  data: { kind: "WEEKLY_REPORT", trigger: "SCHEDULED", status: "FAILED", idempotencyKey: weeklyKey, errorMessage: "ga4 down" },
});
const reportRetry = await storeWeeklyReport("SCHEDULED", weeklyKey);
assert.equal(reportRetry.status, "SUCCESS", "a FAILED weekly report claim must be re-claimable");
const reportRows = await db.growthSyncRun.findMany({ where: { idempotencyKey: weeklyKey } });
assert.equal(reportRows.length, 1);
assert.equal(reportRows[0].id, failedReport.id);
assert.equal(reportRows[0].status, "SUCCESS");

const reportSkip = await storeWeeklyReport("SCHEDULED", weeklyKey);
assert.equal(reportSkip.status, "SKIPPED", "an already-successful claim must be respected");
await db.growthSyncRun.deleteMany({ where: { idempotencyKey: weeklyKey } });
console.log("✓ weekly report lease retries failures and skips completed claims");

// ── 7) Dashboard Search Console queries + settings validation ──
await db.growthSearchDaily.deleteMany({});
const todayKey = tehranDayKey(new Date());
const yesterdayKey = tehranDayKey(new Date(Date.now() - 86_400_000));
const olderKey = tehranDayKey(new Date(Date.now() - 3 * 86_400_000));

await db.growthSearchDaily.create({
  data: { day: "2020-01-01", dimension: "SITE", key: "", impressions: 900_000, clicks: 50_000, ctr: 0.05, position: 3 },
});
await db.growthSearchDaily.create({
  data: { day: todayKey, dimension: "SITE", key: "", impressions: 100, clicks: 10, ctr: 0.1, position: 8 },
});
await db.growthSearchDaily.create({
  data: { day: yesterdayKey, dimension: "SITE", key: "", impressions: 50, clicks: 5, ctr: 0.1, position: 9 },
});
await db.growthSearchDaily.create({
  data: { day: olderKey, dimension: "QUERY", key: "کوئری اسنپ‌شات قدیمی", impressions: 99_999, clicks: 100, ctr: 0.001, position: 50 },
});
await db.growthSearchDaily.create({
  data: { day: todayKey, dimension: "QUERY", key: "خرید ویلا جاده سنتو", impressions: 12, clicks: 2, ctr: 0.16, position: 11 },
});

const dashboard = await getGrowthDashboard(ADMIN);
assert.equal(dashboard.searchConsole.available, true);
assert.equal(
  dashboard.searchConsole.last30Days.impressions,
  150,
  "last-30-days totals must come from the most recent SITE rows, never the oldest table rows"
);
assert.equal(dashboard.searchConsole.daily[0].day, yesterdayKey);
assert.equal(dashboard.searchConsole.daily[dashboard.searchConsole.daily.length - 1].day, todayKey);
assert.equal(
  dashboard.searchConsole.topQueries.length,
  1,
  "top queries must come from the LATEST snapshot day only"
);
assert.equal(dashboard.searchConsole.topQueries[0].query, "خرید ویلا جاده سنتو");

// Settings validation: weekday range and strict HH:MM windows.
await assert.rejects(
  () => updateGrowthSettingsAction(ADMIN, { "growthEngine.weeklyReportTehranWeekday": "9" }),
  /یکشنبه/,
  "weekday outside 0-6 must be rejected"
);
await assert.rejects(
  () => updateGrowthSettingsAction(ADMIN, { "growthEngine.syncWindowTehran": "25:99" }),
  /04:05/,
  "invalid HH:MM window must be rejected"
);
const updated = await updateGrowthSettingsAction(ADMIN, {
  "growthEngine.weeklyReportTehranWeekday": "4",
  "growthEngine.syncWindowTehran": "04:05",
});
assert.deepEqual(updated.updated.sort(), ["growthEngine.syncWindowTehran", "growthEngine.weeklyReportTehranWeekday"]);
await db.systemSetting.deleteMany({ where: { key: { in: ["growthEngine.weeklyReportTehranWeekday", "growthEngine.syncWindowTehran"] } } });
await db.growthSearchDaily.deleteMany({});
console.log("✓ dashboard reads the latest GSC snapshots; settings validation is strict");

// ── 8) Funnel series uses Tehran calendar day labels (event alignment) ──
const eventDay = tehranDayKey(new Date());
await db.growthEventDaily.upsert({
  where: { day_kind_channel: { day: eventDay, kind: "SEARCH_USED", channel: "SITE" } },
  create: { day: eventDay, kind: "SEARCH_USED", channel: "SITE", count: 7 },
  update: { count: 7 },
});
const funnel = await funnelStats(ADMIN, 30);
assert.equal(
  funnel.series[funnel.series.length - 1].day,
  eventDay,
  "the newest funnel bucket must be labeled with the Tehran day of the event aggregates"
);
assert.ok(funnel.totals.searchUsed >= 7, "aggregated events recorded with a Tehran day key must appear in the funnel");
await db.growthEventDaily.deleteMany({ where: { day: eventDay } });
console.log("✓ funnel buckets and event aggregates share the Asia/Tehran day convention");

console.log("\nAudit regression suite passed.");
process.exit(0);
