import assert from "node:assert/strict";
import { db } from "../src/lib/db.ts";
import { setSetting, getSetting } from "../src/server/settings.ts";
import { getSeoAutopilotDashboard } from "../src/server/seo-autopilot/service.ts";
import {
  registerSeoScheduler,
  runSchedulerTick,
  stopScheduler,
  getSchedulerStatus,
} from "../src/server/seo-autopilot/scheduler.ts";
import {
  tehranDayKey,
  isDueForDailyAudit,
  nextDailyRunInstant,
  dailyRunInstantOnTehranDay,
} from "../src/server/seo-autopilot/schedule.ts";

process.env.ASSISTANT_AI_DISABLED = "true"; // deterministic tests — never call AI

const SECRET_SENTINEL = "test-secret-" + "x".repeat(40);
process.env.SEO_AUTOPILOT_CRON_SECRET = SECRET_SENTINEL;

const SCHEDULED_NOW = new Date("2026-01-20T05:30:00.000Z"); // 09:00 Asia/Tehran → after 03:15 window
const NEXT_DAY_NOW = new Date("2026-01-21T05:30:00.000Z");
const BEFORE_WINDOW = new Date("2026-01-20T23:00:00.000Z"); // 02:30 Tehran — before 03:15

let auditCalls = 0;

function mockRunner(behaviour) {
  auditCalls = 0;
  return async (options) => {
    auditCalls += 1;
    assert.equal(options.trigger, "SCHEDULED", "scheduler must always use the SCHEDULED trigger");
    const result = behaviour(options);
    return result;
  };
}

async function cleanState() {
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.schedulerState" } });
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.enabled" } });
  await db.seoAuditRun.deleteMany({ where: { trigger: "SCHEDULED" } });
}

try {
  // ── 1) Tehran calendar helpers ───────────────────────────────────────────
  const beforeWindow = new Date("2026-01-20T23:00:00.000Z"); // 02:30 Tehran on Jan 21 — before the 03:15 window
  const beforeWindowKey = tehranDayKey(beforeWindow);
  assert.equal(beforeWindowKey, "2026-01-21");
  assert.equal(tehranDayKey(SCHEDULED_NOW), "2026-01-20"); // 09:00 Tehran on Jan 20
  const window = dailyRunInstantOnTehranDay(SCHEDULED_NOW);
  assert.equal(tehranDayKey(window), "2026-01-20");
  assert.equal(window.toISOString(), new Date("2026-01-19T23:45:00.000Z").toISOString()); // 03:15 Tehran = 23:45 UTC prev day
  const nextRun = nextDailyRunInstant(SCHEDULED_NOW);
  assert.equal(nextRun.toISOString(), new Date("2026-01-20T23:45:00.000Z").toISOString()); // tomorrow 03:15 Tehran
  console.log("✓ Asia/Tehran day key and 03:15 daily window computation");

  assert.equal(isDueForDailyAudit(SCHEDULED_NOW, null), true, "initial audit is always due");
  assert.equal(
    isDueForDailyAudit(SCHEDULED_NOW, new Date("2026-01-20T04:00:00.000Z")),
    false,
    "same Tehran day success blocks the daily run",
  );
  assert.equal(
    isDueForDailyAudit(SCHEDULED_NOW, new Date("2026-01-19T10:00:00.000Z")),
    true,
    "yesterday's success makes today due after the window",
  );
  assert.equal(
    isDueForDailyAudit(beforeWindow, new Date("2026-01-19T10:00:00.000Z")),
    false,
    "before the 03:15 Tehran window nothing runs",
  );
  console.log("✓ due calculation: initial run, Tehran day rollover and window gate");

  // ── 2) Environment protection of registerSeoScheduler ────────────────
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  registerSeoScheduler();
  assert.equal((await getSchedulerStatus()).registered, false, "dev environment must not start the scheduler");

  process.env.NODE_ENV = "production";
  process.env.SEO_SCHEDULER_DISABLED = "true";
  registerSeoScheduler();
  assert.equal((await getSchedulerStatus()).registered, false, "kill switch must prevent startup");

  delete process.env.SEO_SCHEDULER_DISABLED;
  delete process.env.NEXT_PUBLIC_SITE_URL;
  registerSeoScheduler();
  assert.equal(
    (await getSchedulerStatus()).registered,
    false,
    "spawned local/test servers without a configured origin must stay passive",
  );

  process.env.NEXT_PUBLIC_SITE_URL = "https://www.vilasento.ir";
  registerSeoScheduler(); // production + explicit origin → armed (timer unref'd, first tick delayed)
  assert.equal((await getSchedulerStatus()).registered, true, "production arms the internal scheduler");
  stopScheduler(); // graceful shutdown path
  process.env.NODE_ENV = previousEnv;
  delete process.env.NEXT_PUBLIC_SITE_URL;
  console.log("✓ scheduler armed only in production with an explicit site origin; kill switch and shutdown work");

  // ── 3) Initial execution without any prior audit ────────────────────
  await cleanState();
  const initial = await runSchedulerTick({
    now: SCHEDULED_NOW,
    runAudit: mockRunner(() => ({ skipped: false, run: { completedAt: SCHEDULED_NOW } })),
  });
  assert.equal(initial.action, "RUN_STARTED");
  assert.equal(auditCalls, 1, "first tick must trigger exactly one scheduled audit");
  const stateAfterInitial = JSON.parse(await getSetting("seoAutopilot.schedulerState") ?? "{}");
  assert.equal(stateAfterInitial.lastSuccessAt, SCHEDULED_NOW.toISOString());
  assert.equal(stateAfterInitial.dayKey, "2026-01-20");
  assert.equal(stateAfterInitial.attempts, 0);
  console.log("✓ automatic first execution when no successful audit exists");

  // ── 4) Same Tehran day → not due; next Tehran day → due again ───────────
  const repeat = await runSchedulerTick({
    now: SCHEDULED_NOW,
    runAudit: mockRunner(() => { throw new Error("must not be called"); }),
  });
  assert.equal(repeat.action, "NOT_DUE");
  assert.equal(auditCalls, 0, "persisted daily state must prevent duplicate daily execution");
  const nextDay = await runSchedulerTick({
    now: NEXT_DAY_NOW,
    runAudit: mockRunner(() => ({ skipped: false, run: { completedAt: NEXT_DAY_NOW } })),
  });
  assert.equal(nextDay.action, "RUN_STARTED", "Tehran day rollover must schedule the next audit");
  console.log("✓ daily execution and Tehran-day rollover recovery");

  // ── 5) Pause/resume is an explicit administrator decision ───────────────
  await setSetting("seoAutopilot.enabled", "false");
  const paused = await runSchedulerTick({
    now: NEXT_DAY_NOW,
    runAudit: mockRunner(() => { throw new Error("must not be called"); }),
  });
  assert.equal(paused.action, "DISABLED");
  const pausedState = JSON.parse(await getSetting("seoAutopilot.schedulerState") ?? "{}");
  assert.equal(pausedState.status, "PAUSED");
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.enabled" } });
  console.log("✓ administrator pause is respected and persists in state");

  // ── 6) Failure recovery: backoff, retry, exhaustion ─────────────────────
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.schedulerState" } });
  const failingRunner = mockRunner(() => { throw new Error("boom"); });
  const failure1 = await runSchedulerTick({ now: SCHEDULED_NOW, runAudit: failingRunner });
  assert.equal(failure1.action, "ERROR");
  assert.equal(auditCalls, 1);
  const backoff = await runSchedulerTick({ now: new Date(SCHEDULED_NOW.getTime() + 5 * 60_000), runAudit: failingRunner });
  assert.equal(backoff.action, "BACKOFF", "failed attempts must back off for 30 minutes");
  assert.equal(auditCalls, 1);
  const attempt2 = await runSchedulerTick({ now: new Date(SCHEDULED_NOW.getTime() + 31 * 60_000), runAudit: failingRunner });
  assert.equal(attempt2.action, "ERROR");
  const attempt3 = await runSchedulerTick({
    now: new Date(SCHEDULED_NOW.getTime() + 62 * 60_000),
    runAudit: failingRunner,
  });
  assert.equal(attempt3.action, "ERROR");
  const exhausted = await runSchedulerTick({
    now: new Date(SCHEDULED_NOW.getTime() + 200 * 60_000),
    runAudit: failingRunner,
  });
  assert.equal(exhausted.action, "ATTEMPTS_EXHAUSTED");
  assert.equal(auditCalls, 3, "at most three attempts per Tehran day");
  console.log("✓ failed run recovery with bounded retries, backoff and exhaustion");

  // ── 7) Cross-process duplicate protection (real claim path) ─────────────
  await cleanState();
  await db.seoAuditRun.deleteMany({ where: { idempotencyKey: { startsWith: "scheduled:" } } });
  const fixturePath = "/__scheduler-test__/listing";
  let networkCalls = 0;
  const fixtureFetcher = async (input) => {
    networkCalls += 1;
    const url = new URL(String(input));
    if (url.pathname === "/sitemap.xml") {
      return new Response('<urlset><url><loc>' + fixturePath + '</loc></url></urlset>', {
        status: 200,
        headers: { "content-type": "application/xml" },
      });
    }
    if (url.pathname === fixturePath) {
      return new Response(
        '<html><head><title>عنوان</title><meta name="description" content="توضیح واقعی صفحه"><link rel="canonical" href="' + fixturePath + '"><meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="i"></head><body><h1>عنوان</h1></body></html>',
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    throw new Error("Unexpected test URL: " + url.toString());
  };

  const first = await runSchedulerTick({ now: SCHEDULED_NOW, fetcher: fixtureFetcher });
  assert.equal(first.action, "RUN_STARTED", "real scheduled run must complete");
  const callsAfterFirst = networkCalls;
  const second = await runSchedulerTick({ now: SCHEDULED_NOW, fetcher: fixtureFetcher });
  assert.equal(
    ["ALREADY_COMPLETED", "NOT_DUE"].includes(second.action),
    true,
    "a completed Tehran day must not crawl again",
  );
  assert.equal(networkCalls, callsAfterFirst, "no HTTP request may happen for an already-completed day");
  assert.equal(
    await db.seoAuditRun.count({ where: { trigger: "SCHEDULED", status: "COMPLETED" } }),
    1,
  );
  const completedRun = await db.seoAuditRun.findFirst({ where: { trigger: "SCHEDULED" } });
  assert.equal(
    completedRun.idempotencyKey.startsWith("scheduled:2026-01-20"),
    true,
    "scheduled runs use Tehran-day idempotency keys",
  );
  console.log("✓ DB-level duplicate protection for scheduled runs (unique day key + lease)");

  // ── 8) Origin comes from configuration, never from request headers ──────
  assert.equal(
    completedRun.siteOrigin.startsWith("http://localhost:3000"),
    true,
    "crawler origin must come from the configured site URL (NEXT_PUBLIC_SITE_URL unset in tests)",
  );
  console.log("✓ SSRF-safe origin derived from application configuration only");

  // ── 9) Secret redaction on the dashboard payload ────────────────────────
  const dashboard = await getSeoAutopilotDashboard({ id: "scheduler-ci", role: "SUPER_ADMIN" });
  const payload = JSON.stringify(dashboard);
  assert.equal(payload.includes(SECRET_SENTINEL), false, "cron secret must never appear in API payloads");
  assert.equal(payload.includes("schedulerState"), false, "raw scheduler state rows must not be exposed");
  assert.ok(dashboard.scheduler.dailyWindowTehran);
  assert.equal(dashboard.dataSources.searchConsole, false, "unconnected Google sources are reported honestly");
  assert.equal(dashboard.dataSources.aiEnhancement, false, "AI disabled in tests is reported honestly");
  console.log("✓ dashboard exposes scheduler/coverage status without any secret");

  console.log("\\nSEO Autopilot scheduler tests passed.");
} finally {
  await cleanState();
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.enabled" } });
  await db.seoCrawlUrl.deleteMany({ where: { url: { contains: "__scheduler-test__" } } });
  await db.seoFinding.deleteMany({ where: { url: { contains: "__scheduler-test__" } } });
  await db.seoFix.deleteMany({ where: { url: { contains: "__scheduler-test__" } } });
  delete process.env.SEO_SCHEDULER_DISABLED;
  delete process.env.SEO_AUTOPILOT_CRON_SECRET;
  await db.$disconnect().catch(() => {});
}
