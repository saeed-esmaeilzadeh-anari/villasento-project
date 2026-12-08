import assert from "node:assert/strict";
import {
  isDailySyncDue,
  isWeeklyReportDue,
  registerGrowthScheduler,
  stopGrowthScheduler,
  growthSchedulerRuntimeStatus,
} from "../src/server/growth/scheduler.ts";
import { runGscSync } from "../src/server/growth/sync.ts";

process.env.ASSISTANT_AI_DISABLED = "true"; // deterministic tests — never call AI

// ── daily due-ness (Asia/Tehran window, persisted-state based) ──
const WINDOW = 4 * 60 + 5; // 04:05 Tehran
const BEFORE_WINDOW = new Date("2026-01-20T23:00:00.000Z"); // 02:30 Tehran
const STILL_BEFORE = new Date("2026-01-20T23:59:00.000Z");   // 03:29 Tehran — before 04:05
const IN_WINDOW = new Date("2026-01-21T00:59:00.000Z");      // 04:29 Tehran on the 21st
const LATER_IN_WINDOW = new Date("2026-01-21T05:30:00.000Z"); // 09:00 Tehran on the 21st

assert.equal(isDailySyncDue(BEFORE_WINDOW, null, WINDOW), false, "before the window: not due");
assert.equal(isDailySyncDue(STILL_BEFORE, null, WINDOW), false, "03:29 Tehran is still before 04:05");
assert.equal(isDailySyncDue(IN_WINDOW, null, WINDOW), true, "no previous success + window passed = due");
assert.equal(
  isDailySyncDue(LATER_IN_WINDOW, new Date("2026-01-21T01:00:00.000Z"), WINDOW),
  false,
  "already synced today (Tehran day) = not due"
);
assert.equal(
  isDailySyncDue(LATER_IN_WINDOW, new Date("2026-01-20T02:00:00.000Z"), WINDOW),
  true,
  "last success on the previous Tehran day = due again"
);

// ── weekly due-ness (weekday 5 = پنجشنبه/Friday via getUTCDay of Tehran day) ──
// Tehran Friday 2026-01-23: 01:30 Tehran (before window) and 04:29 Tehran (after window).
const FRIDAY_EARLIER = new Date("2026-01-22T22:00:00.000Z"); // Tehran Fri 01:30
const FRIDAY_IN_WINDOW = new Date("2026-01-23T00:59:00.000Z"); // Tehran Fri 04:29
const NEXT_FRIDAY = new Date("2026-01-30T00:59:00.000Z"); // Tehran Fri next week
assert.equal(isWeeklyReportDue(FRIDAY_EARLIER, null, 5, WINDOW), false, "before the window on the report day");
assert.equal(isWeeklyReportDue(FRIDAY_IN_WINDOW, null, 5, WINDOW), true, "window passed on the report day = due");
assert.equal(
  isWeeklyReportDue(FRIDAY_IN_WINDOW, FRIDAY_EARLIER, 5, WINDOW),
  false,
  "a success in the same Tehran week blocks the weekly report"
);
assert.equal(isWeeklyReportDue(NEXT_FRIDAY, FRIDAY_IN_WINDOW, 5, WINDOW), true, "next week = due again");
assert.equal(isWeeklyReportDue(FRIDAY_IN_WINDOW, null, 3, WINDOW), false, "wrong weekday = not due");

// ── arming gates (production-only, never during build, kill switches) ──
const ORIGINAL = {
  NODE_ENV: process.env.NODE_ENV,
  NEXT_PHASE: process.env.NEXT_PHASE,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  GROWTH_SCHEDULER_DISABLED: process.env.GROWTH_SCHEDULER_DISABLED,
};

function restore() {
  for (const [k, v] of Object.entries(ORIGINAL)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  stopGrowthScheduler();
}

try {
  process.env.NODE_ENV = "test";
  delete process.env.NEXT_PHASE;
  process.env.NEXT_PUBLIC_SITE_URL = "https://www.vilasento.ir";
  delete process.env.GROWTH_SCHEDULER_DISABLED;
  registerGrowthScheduler();
  assert.equal(growthSchedulerRuntimeStatus().registered, false, "never arms outside production");
  stopGrowthScheduler();

  process.env.NODE_ENV = "production";
  process.env.NEXT_PHASE = "phase-production-build";
  registerGrowthScheduler();
  assert.equal(growthSchedulerRuntimeStatus().registered, false, "never arms during build");
  stopGrowthScheduler();
  delete process.env.NEXT_PHASE;

  process.env.GROWTH_SCHEDULER_DISABLED = "true";
  registerGrowthScheduler();
  assert.equal(growthSchedulerRuntimeStatus().registered, false, "env kill switch respected");
  stopGrowthScheduler();
  delete process.env.GROWTH_SCHEDULER_DISABLED;

  process.env.NEXT_PUBLIC_SITE_URL = "";
  registerGrowthScheduler();
  assert.equal(growthSchedulerRuntimeStatus().registered, false, "no explicit origin = stay passive (anti-crawl guard)");
  stopGrowthScheduler();

  process.env.NEXT_PUBLIC_SITE_URL = "https://www.vilasento.ir";
  registerGrowthScheduler();
  assert.equal(growthSchedulerRuntimeStatus().registered, true, "arms in production with an explicit origin");
  registerGrowthScheduler();
  assert.equal(growthSchedulerRuntimeStatus().registered, true, "singleton: second call is a no-op");
  stopGrowthScheduler();
  assert.equal(growthSchedulerRuntimeStatus().stopped, true, "stop marks the scheduler stopped");
  assert.equal(growthSchedulerRuntimeStatus().registered, true, "armed flag stays for the process lifetime (singleton)");
} finally {
  restore();
}

// ── DB-level duplicate protection for the scheduled sync (real lease) ──
// Uses the test database (DATABASE_URL from env/CI); honest failure is expected
// because no real Google connection exists in tests.
const before = await runGscSync("SCHEDULED");
assert.equal(before.status, "FAILED", "without a Google connection the sync fails honestly");
assert.ok(
  (before.errorMessage ?? "").includes("Search Console"),
  "the failure message names the real reason"
);
const second = await runGscSync("SCHEDULED");
assert.ok(second.stats && second.stats.skipped === true, "the per-Tehran-day lease blocks a second scheduled claim");
const manual = await runGscSync("MANUAL");
assert.equal(manual.status, "FAILED", "manual sync also fails honestly without a connection");

// clean up the ledger rows created by this suite
const { db } = await import("../src/lib/db.ts");
await db.growthSyncRun.deleteMany({ where: { kind: "GSC_SYNC" } });

console.log("AI Growth Engine scheduler tests passed.");
