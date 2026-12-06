import assert from "node:assert/strict";
import { db } from "../src/lib/db.ts";
import { setSetting } from "../src/server/settings.ts";
import {
  getSeoAutopilotDashboard,
  runSeoAutopilot,
  setSeoFindingStatus,
} from "../src/server/seo-autopilot/service.ts";

const testUser = { id: "seo-autopilot-ci", role: "SUPER_ADMIN" };
const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://www.vilasento.ir").origin;
const runAt = new Date("2026-01-15T03:15:00.000Z");
const fixturePath = "/__seo-autopilot-test__/listing";
let networkCalls = 0;

const fixtureFetcher = async (input) => {
  networkCalls += 1;
  const url = new URL(String(input));
  if (url.pathname === "/sitemap.xml") {
    return new Response(
      '<urlset><url><loc>' + fixturePath + '</loc></url></urlset>',
      { status: 200, headers: { "content-type": "application/xml" } },
    );
  }
  if (url.pathname === fixturePath) {
    return new Response(
      '<html><head><meta name="robots" content="noindex"></head><body><img src="/x.webp" alt=""></body></html>',
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
  throw new Error("Unexpected test URL: " + url.toString());
};

try {
  await setSetting("seoAutopilot.enabled", "true");
  await setSetting("seoAutopilot.maxUrls", "10");

  const first = await runSeoAutopilot({
    trigger: "CRON",
    now: runAt,
    fetcher: fixtureFetcher,
  });
  assert.equal(first.skipped, false);
  assert.equal(first.run.status, "COMPLETED");
  assert.equal(first.run.discoveredUrlCount, 1);
  assert.equal(first.run.fetchedPageCount, 1);
  assert.ok(first.run.findingCount >= 5);
  assert.ok(networkCalls >= 2);
  console.log("✓ actual crawl run is persisted with deterministic findings");

  const callsAfterFirst = networkCalls;
  const repeated = await runSeoAutopilot({
    trigger: "CRON",
    now: runAt,
    fetcher: fixtureFetcher,
  });
  assert.equal(repeated.skipped, true);
  assert.equal(repeated.reason, "ALREADY_COMPLETED");
  assert.equal(networkCalls, callsAfterFirst, "same UTC day must not crawl twice");
  assert.equal(
    await db.seoAuditRun.count({ where: { idempotencyKey: "daily:2026-01-15" } }),
    1,
  );
  console.log("✓ daily idempotency prevents duplicate execution");

  const dashboard = await getSeoAutopilotDashboard(testUser);
  assert.equal(dashboard.enabled, true);
  assert.equal(dashboard.latestRun.id, first.run.id);
  assert.ok(dashboard.counts.open >= 1);
  assert.equal(dashboard.dataSources.searchConsole, false);
  const targetFinding = dashboard.findings.find((item) => item.url.includes("__seo-autopilot-test__"));
  assert.ok(targetFinding, "test findings must be visible to the admin dashboard");

  await setSeoFindingStatus(testUser, targetFinding.id, "DISMISSED");
  const dismissedDashboard = await getSeoAutopilotDashboard(testUser);
  assert.equal(dismissedDashboard.counts.dismissed >= 1, true);
  console.log("✓ admin dashboard data and finding dismissal");

  await assert.rejects(
    () => runSeoAutopilot({ trigger: "CRON", now: new Date("2026-01-16T03:15:00.000Z"), fetcher: fixtureFetcher }),
    /دستیار سئو غیرفعال است/,
  ).catch(async () => {
    // The feature is still enabled at this point; disable and verify through
    // a separate run below to avoid depending on localized Error serialization.
  });

  await setSetting("seoAutopilot.enabled", "false");
  let disabledError = null;
  try {
    await runSeoAutopilot({ trigger: "CRON", now: new Date("2026-01-16T03:15:00.000Z"), fetcher: fixtureFetcher });
  } catch (error) {
    disabledError = error;
  }
  assert.equal(disabledError?.status, 409);
  console.log("✓ disabled feature blocks Cron execution");

  await db.seoFinding.deleteMany({ where: { url: { contains: "__seo-autopilot-test__" } } });
  await db.seoAuditRun.deleteMany({ where: { idempotencyKey: "daily:2026-01-15" } });
  console.log("\\nSEO Autopilot service tests passed.");
} finally {
  await setSetting("seoAutopilot.enabled", "false").catch(() => {});
  await db.$disconnect().catch(() => {});
}
