import assert from "node:assert/strict";
import { db } from "../src/lib/db.ts";
import { setSetting } from "../src/server/settings.ts";
import {
  getSeoAutopilotDashboard,
  runSeoAutopilot,
  runSeoAutopilotForAdmin,
} from "../src/server/seo-autopilot/service.ts";
import { markBatchChecked, selectAuditBatch } from "../src/server/seo-autopilot/coverage.ts";

process.env.ASSISTANT_AI_DISABLED = "true"; // deterministic tests — never call AI

const testUser = { id: "seo-autopilot-ci", role: "SUPER_ADMIN" };
const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://www.vilasento.ir").origin;
const runAt = new Date("2026-01-15T03:15:00.000Z");
const nextDayAt = new Date("2026-01-16T03:15:00.000Z");
const fixturePath = "/__seo-autopilot-test__/listing";
const TEST_MARK = "__seo-autopilot-test__";
let networkCalls = 0;

/** When `broken` is false the fixture page is fully valid SEO-wise. */
function makeFetcher({ broken = true } = {}) {
  networkCalls = 0;
  return async (input) => {
    networkCalls += 1;
    const url = new URL(String(input));
    if (url.pathname === "/sitemap.xml") {
      return new Response(
        '<urlset><url><loc>' + fixturePath + '</loc></url></urlset>',
        { status: 200, headers: { "content-type": "application/xml" } },
      );
    }
    if (url.pathname === fixturePath) {
      if (broken) {
        return new Response(
          '<html><head><meta name="robots" content="noindex"></head><body><img src="/x.webp" alt=""></body></html>',
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      const og = '<meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="i">';
      return new Response(
        '<html><head><title>عنوان صفحه</title><meta name="description" content="توضیح واقعی صفحه">' +
        og + '<link rel="canonical" href="' + fixturePath + '"></head><body><h1>عنوان</h1></body></html>',
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    throw new Error("Unexpected test URL: " + url.toString());
  };
}

async function cleanTestData() {
  await db.seoFix.deleteMany({ where: { url: { contains: TEST_MARK } } });
  await db.seoFinding.deleteMany({ where: { url: { contains: TEST_MARK } } });
  await db.seoCrawlUrl.deleteMany({ where: { url: { contains: TEST_MARK } } });
  await db.seoAuditRun.deleteMany({ where: { idempotencyKey: { contains: TEST_MARK } } });
  await db.seoAuditRun.deleteMany({ where: { idempotencyKey: "daily:2026-01-15" } });
  await db.seoAuditRun.deleteMany({ where: { idempotencyKey: "daily:2026-01-16" } });
  await db.seoAuditRun.deleteMany({ where: { trigger: "SCHEDULED" } });
}

try {
  await assert.rejects(
    () => runSeoAutopilotForAdmin({ id: "agent-1", role: "AGENT" }, { trigger: "MANUAL" }),
    (error) => error?.status === 403,
  );
  console.log("✓ manual execution is restricted to admin roles");

  await cleanTestData();
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.enabled" } });

  // ── Auto-activation: no setting row exists → the system is active by default
  const firstFetcher = makeFetcher({ broken: true });
  const first = await runSeoAutopilot({
    trigger: "CRON",
    now: runAt,
    fetcher: firstFetcher,
  });
  assert.equal(first.skipped, false);
  assert.equal(first.run.status, "COMPLETED");
  assert.equal(first.run.discoveredUrlCount, 1);
  assert.equal(first.run.fetchedPageCount, 1);
  assert.ok(first.run.findingCount >= 5);
  assert.ok(networkCalls >= 2);
  const firstSummary = first.summary;
  assert.equal(firstSummary.inventoryTotal, 1, "discovered URL must enter the persistent inventory");
  assert.ok(firstSummary.coverage.checked >= 1, "coverage counters must reflect the inspected batch");
  assert.ok(firstSummary.fixes, "summary must contain the fix-engine section");
  console.log("✓ auto-activated first run persisted with deterministic findings and coverage");

  const callsAfterFirst = networkCalls;
  const repeated = await runSeoAutopilot({
    trigger: "CRON",
    now: runAt,
    fetcher: firstFetcher,
  });
  assert.equal(repeated.skipped, true);
  assert.equal(repeated.reason, "ALREADY_COMPLETED");
  assert.equal(networkCalls, callsAfterFirst, "same UTC day must not crawl twice");
  assert.equal(
    await db.seoAuditRun.count({ where: { idempotencyKey: "daily:2026-01-15" } }),
    1,
  );
  console.log("✓ daily idempotency prevents duplicate execution");

  // ── SCHEDULED trigger: Tehran-day idempotency ─────────────────────────────
  await cleanTestData();
  const scheduledFirst = await runSeoAutopilot({
    trigger: "SCHEDULED",
    now: runAt,
    fetcher: makeFetcher({ broken: true }),
  });
  assert.equal(scheduledFirst.skipped, false, "scheduled run must execute");
  const scheduledRepeat = await runSeoAutopilot({
    trigger: "SCHEDULED",
    now: runAt,
    fetcher: makeFetcher({ broken: true }),
  });
  assert.equal(scheduledRepeat.skipped, true);
  assert.equal(scheduledRepeat.reason, "ALREADY_COMPLETED", "same Tehran day must not crawl twice");
  console.log("✓ scheduler trigger uses Tehran-day idempotency");

  // ── Fair rotating batch selection ────────────────────────────────────────
  const batchRows = [
    { url: origin + "/a-old", pathname: "/a-old", priorityHint: 40, lastCheckedAt: new Date("2026-01-10T00:00:00.000Z") },
    { url: origin + "/b-fresh", pathname: "/b-fresh", priorityHint: 5, lastCheckedAt: new Date("2026-01-14T00:00:00.000Z") },
    { url: origin + "/c-never", pathname: "/c-never", priorityHint: 5, lastCheckedAt: null },
  ];
  for (const row of batchRows) {
    await db.seoCrawlUrl.upsert({ where: { url: row.url }, create: row, update: row });
  }
  const batch = await selectAuditBatch(10);
  assert.equal(batch[0].url, origin + "/c-never", "never-checked URLs come first");
  assert.equal(batch[1].url, origin + "/a-old", "then the least-recently checked URL");
  await markBatchChecked(
    batchRows.map((row) => ({ url: row.url, status: 200, severities: [], failed: false })),
    { runId: "coverage-test", now: runAt },
  );
  const afterBatch = await db.seoCrawlUrl.findFirst({ where: { url: origin + "/c-never" } });
  assert.equal(afterBatch.checkCount, 1, "rotation bookkeeping must persist");
  await db.seoCrawlUrl.deleteMany({ where: { url: { in: batchRows.map((row) => row.url) } } });
  console.log("✓ rotating batch selection: unchecked first, then oldest-checked");

  // ── Reconciliation: fixed issues are detected on the next clean audit ────
  const fixtureOpenBefore = await db.seoFinding.count({
    where: { url: { contains: TEST_MARK }, status: "OPEN" },
  });
  assert.ok(fixtureOpenBefore >= 5, "the broken fixture audit must have left open findings");
  const second = await runSeoAutopilot({
    trigger: "CRON",
    now: nextDayAt,
    fetcher: makeFetcher({ broken: false }),
  });
  assert.equal(second.skipped, false);
  assert.equal(second.run.findingCount, 0, "the repaired fixture page must produce no findings");
  const fixtureOpenAfter = await db.seoFinding.count({
    where: { url: { contains: TEST_MARK }, status: "OPEN" },
  });
  const fixtureFixedAfter = await db.seoFinding.count({
    where: { url: { contains: TEST_MARK }, status: "FIXED" },
  });
  assert.equal(fixtureOpenAfter, 0, "no open finding may remain for the repaired page");
  assert.ok(fixtureFixedAfter >= fixtureOpenBefore, "previous findings must be marked FIXED");
  assert.ok(second.summary.fixes.proposed !== undefined);
  console.log("✓ reconciliation marks genuinely fixed issues as FIXED");

  // ── Dashboard data and finding dismissal ─────────────────────────────────
  const dashboardAfter = await getSeoAutopilotDashboard(testUser);
  assert.ok(dashboardAfter.scheduler.dailyWindowTehran, "dashboard exposes the scheduler status");
  assert.ok(dashboardAfter.coverage, "dashboard exposes coverage counters");
  console.log("✓ admin dashboard exposes scheduler and coverage status");

  // ── Explicit admin pause still blocks execution ──────────────────────
  await setSetting("seoAutopilot.enabled", "false");
  let disabledError = null;
  try {
    await runSeoAutopilot({ trigger: "CRON", now: new Date("2026-01-17T03:15:00.000Z"), fetcher: makeFetcher({ broken: true }) });
  } catch (error) {
    disabledError = error;
  }
  assert.equal(disabledError?.status, 409);
  console.log("✓ explicit administrator pause blocks execution");

  console.log("\\nSEO Autopilot service tests passed.");
} finally {
  await cleanTestData();
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.enabled" } });
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.schedulerState" } });
  await db.$disconnect().catch(() => {});
}
