import { db } from "@/lib/db";
import { getGrowthSetting, getGrowthSettingBoolean } from "./settings";
import { runGscSync } from "./sync";
import { storeWeeklyReport } from "./reports";
import { tehranDayKey, tehranMinutesOfDay, tehranInstantOnDay } from "@/server/seo-autopilot/schedule";

/**
 * Internal, self-managed scheduler for the AI Growth Engine.
 *
 * Same architecture and guarantees as the SEO Autopilot scheduler (which this
 * project already trusts in production):
 *  - starts with the production Node.js server via src/instrumentation.ts —
 *    no cPanel Cron, no scheduler secret, no extra env var;
 *  - fixed daily window in Asia/Tehran (default 04:05, configured via
 *    settings — AFTER the SEO Autopilot's 03:15 window so the two never
 *    compete for the SQLite write window);
 *  - due-ness derives from persisted SQLite state (job ledger), so restarts
 *    never lose the "already done today" decision;
 *  - duplicate execution across processes is impossible: the sync claims a
 *    unique per-Tehran-day idempotencyKey through a unique SQLite constraint
 *    (compare-and-swap), the weekly report the same per-week key;
 *  - bounded retries with backoff, guarded ticks with no unhandled
 *    rejections, unref'd timers, graceful shutdown on SIGTERM/SIGINT;
 *  - production Node runtime only, never during build, kill switch via
 *    growthEngine.schedulerDisabled setting and GROWTH_SCHEDULER_DISABLED env.
 */

const TICK_INTERVAL_MS = 60_000;
const BOOT_DELAY_MS = 25_000;
const MAX_ATTEMPTS_PER_DAY = 3;
const RETRY_BACKOFF_MS = 30 * 60_000;

const SCHEDULER_STATE_KEY = "growthEngine.schedulerState";

type SchedulerStatus = "WAITING" | "RUNNING" | "PAUSED" | "OFF" | "FAILED";

type SchedulerState = {
  status: SchedulerStatus;
  dayKey: string | null;
  attempts: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
};

const DEFAULT_STATE: SchedulerState = {
  status: "OFF",
  dayKey: null,
  attempts: 0,
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastError: null,
  nextRunAt: null,
};

const runtimeState = {
  started: false,
  ticking: false,
  stopped: false,
  timer: null as ReturnType<typeof setInterval> | null,
  listenersBound: false,
};

async function readState(): Promise<SchedulerState> {
  try {
    const { getSetting } = await import("@/server/settings");
    const raw = await getSetting(SCHEDULER_STATE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<SchedulerState>;
    return { ...DEFAULT_STATE, ...parsed };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

/** Best-effort persistence — a failure here must never break a tick. */
async function writeState(state: SchedulerState): Promise<void> {
  try {
    const { setSetting } = await import("@/server/settings");
    await setSetting(SCHEDULER_STATE_KEY, JSON.stringify(state));
  } catch {
    /* state is advisory; the DB run lease remains the source of truth */
  }
}

function parseWindow(value: string, fallbackMinutes: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value ?? "").trim());
  if (!match) return fallbackMinutes;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return fallbackMinutes;
  return hour * 60 + minute;
}

/** Has the scheduler window passed on this Tehran day (and is it a new day)? */
export function isDailySyncDue(now: Date, lastSuccessAt: Date | null, windowMinutes: number): boolean {
  if (tehranMinutesOfDay(now) < windowMinutes) return false;
  if (!lastSuccessAt) return true;
  return tehranDayKey(lastSuccessAt) !== tehranDayKey(now);
}

/** Weekly due check: configured Tehran weekday (0=Sun … 5=Fri=پنجشنبه). */
export function isWeeklyReportDue(now: Date, lastSuccessAt: Date | null, weekday: number, windowMinutes: number): boolean {
  if (tehranMinutesOfDay(now) < windowMinutes) return false;
  const todayWeekday = (() => {
    const dayKey = tehranDayKey(now);
    const asUtc = new Date(`${dayKey}T00:00:00.000Z`);
    return asUtc.getUTCDay();
  })();
  if (todayWeekday !== weekday) return false;
  if (!lastSuccessAt) return true;
  // Already done this calendar week?
  const weekStart = (date: Date): number => {
    const dayKey = tehranDayKey(date);
    const asUtc = new Date(`${dayKey}T00:00:00.000Z`);
    const offset = (asUtc.getUTCDay() + 6) % 7; // Monday-based
    return new Date(asUtc.getTime() - offset * 24 * 60 * 60_000).getTime();
  };
  return weekStart(lastSuccessAt) !== weekStart(now);
}

async function tick(): Promise<void> {
  if (runtimeState.stopped || runtimeState.ticking) return;
  runtimeState.ticking = true;
  try {
    const disabledEnv = (process.env.GROWTH_SCHEDULER_DISABLED ?? "").trim().toLowerCase() === "true";
    const disabledSetting = await getGrowthSettingBoolean("growthEngine.schedulerDisabled", false);
    const engineEnabled = await getGrowthSettingBoolean("growthEngine.enabled", true);
    if (disabledEnv || disabledSetting || !engineEnabled) {
      await writeState({ ...DEFAULT_STATE, status: "OFF" });
      return;
    }

    const state = await readState();
    const now = new Date();

    // Bounded retries with backoff (per Tehran day).
    if (state.dayKey === tehranDayKey(now) && state.attempts >= MAX_ATTEMPTS_PER_DAY) {
      return;
    }
    if (state.status === "FAILED" && state.lastAttemptAt) {
      const elapsed = now.getTime() - new Date(state.lastAttemptAt).getTime();
      if (elapsed < RETRY_BACKOFF_MS) return;
    }

    const windowMinutes = parseWindow(await getGrowthSetting("growthEngine.syncWindowTehran"), 4 * 60 + 5);
    const weeklyDayRaw = (await getGrowthSetting("growthEngine.weeklyReportTehranWeekday")).trim();
    const weeklyDay = Number(weeklyDayRaw) || 5;
    const weeklyWindow = parseWindow(await getGrowthSetting("growthEngine.weeklyReportWindowTehran"), 4 * 60 + 35);

    const lastSyncSuccess = state.lastSuccessAt ? new Date(state.lastSuccessAt) : null;
    const syncDue = isDailySyncDue(now, lastSyncSuccess, windowMinutes);

    if (syncDue) {
      const nextRunAt = tehranInstantOnDay(now, Math.floor(windowMinutes / 60), windowMinutes % 60);
      await writeState({
        ...state,
        status: "RUNNING",
        dayKey: tehranDayKey(now),
        attempts: state.dayKey === tehranDayKey(now) ? state.attempts : 0,
        lastAttemptAt: now.toISOString(),
        nextRunAt: nextRunAt.toISOString(),
      });
      const result = await runGscSync("SCHEDULED");
      const done = new Date();
      if (result.status === "SUCCESS" && !result.stats?.skipped) {
        await writeState({
          ...DEFAULT_STATE,
          status: "WAITING",
          lastSuccessAt: done.toISOString(),
          nextRunAt: null,
        });
      } else if (result.status === "FAILED") {
        await writeState({
          ...(await readState()),
          status: "FAILED",
          lastError: result.errorMessage ?? "خطای نامشخص",
          lastAttemptAt: done.toISOString(),
        });
      } else {
        // skipped (already synced by another process) → treat as success
        await writeState({
          ...(await readState()),
          status: "WAITING",
          lastSuccessAt: lastSyncSuccess?.toISOString() ?? done.toISOString(),
        });
      }
    }

    // Weekly report — independent of the sync outcome.
    const lastReport = await db.growthSyncRun.findFirst({
      where: { kind: "WEEKLY_REPORT", status: "SUCCESS" },
      orderBy: { startedAt: "desc" },
    }).catch(() => null);
    const reportDue = isWeeklyReportDue(
      now,
      lastReport ? lastReport.startedAt : null,
      weeklyDay,
      weeklyWindow
    );
    if (reportDue) {
      const weekKey = tehranDayKey(now);
      await storeWeeklyReport("SCHEDULED", `weekly-report:${weekKey}`);
    }
  } catch {
    // Never propagate: the website must not crash because of the scheduler.
  } finally {
    runtimeState.ticking = false;
  }
}

export function schedulerStatus(): {
  registered: boolean;
  status: string;
  tickIntervalSeconds: number;
} {
  return {
    registered: runtimeState.started,
    status: runtimeState.stopped ? "STOPPED" : runtimeState.started ? "ACTIVE" : "OFF",
    tickIntervalSeconds: TICK_INTERVAL_MS / 1000,
  };
}

function bindGracefulShutdown(): void {
  if (runtimeState.listenersBound) return;
  runtimeState.listenersBound = true;
  const stop = (signal: string) => {
    stopGrowthScheduler();
    console.log(`[GROWTH_SCHEDULER] graceful shutdown on ${signal} — no further ticks are scheduled.`);
  };
  process.once("SIGTERM", () => stop("SIGTERM"));
  process.once("SIGINT", () => stop("SIGINT"));
}

/** Stops all timers without killing the process (graceful shutdown / tests). */
export function stopGrowthScheduler(): void {
  if (runtimeState.timer) {
    clearInterval(runtimeState.timer);
    runtimeState.timer = null;
  }
  runtimeState.stopped = true;
}

/** Synchronous runtime flag access for tests/diagnostics. */
export function growthSchedulerRuntimeStatus(): { registered: boolean; stopped: boolean } {
  return { registered: runtimeState.started, stopped: runtimeState.stopped };
}

/**
 * Called from src/instrumentation.ts on production server boot.
 * Never throws, never delays startup: the first tick runs BOOT_DELAY_MS later.
 *
 * Safety gate (identical to the SEO Autopilot): the scheduler only arms when
 * NODE_ENV=production AND the canonical site origin is explicitly configured
 * (NEXT_PUBLIC_SITE_URL). Spawned local/test servers stay passive.
 */
export function registerGrowthScheduler(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return; // never during build
  if (process.env.NODE_ENV !== "production") return; // dev/test protection
  if ((process.env.GROWTH_SCHEDULER_DISABLED ?? "").trim().toLowerCase() === "true") return; // kill switch
  if (!process.env.NEXT_PUBLIC_SITE_URL?.trim()) return; // only explicit production origins
  if (runtimeState.started) return; // singleton per process
  runtimeState.started = true;

  bindGracefulShutdown();

  const bootDelay = setTimeout(() => {
    runtimeState.timer = setInterval(() => void tick(), TICK_INTERVAL_MS);
    runtimeState.timer.unref?.();
    void tick();
  }, BOOT_DELAY_MS);
  bootDelay.unref?.();
  console.log(
    "[GROWTH_SCHEDULER] internal scheduler armed — daily Search Console sync window " +
      "04:05 Asia/Tehran (configurable), weekly report Thursdays 04:35, " +
      "first check in " + Math.round(BOOT_DELAY_MS / 1000) + "s, no Cron or secret required.",
  );
}

/** Live scheduler status for the admin dashboard. */
export async function getGrowthSchedulerStatus(): Promise<{
  registered: boolean;
  status: SchedulerStatus;
  nextRunAt: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  dayKey: string | null;
  attemptsToday: number;
  tickIntervalSeconds: number;
  dailyWindowTehran: string;
  note: string;
}> {
  const state = await readState();
  const activeRun = await db.growthSyncRun.findFirst({
    where: { kind: "GSC_SYNC", status: "RUNNING" },
    select: { id: true, startedAt: true },
  });
  const now = new Date();
  const disabledSetting = await getGrowthSettingBoolean("growthEngine.schedulerDisabled", false);
  const status: SchedulerStatus =
    disabledSetting || !(await getGrowthSettingBoolean("growthEngine.enabled", true))
      ? "PAUSED"
      : activeRun
        ? "RUNNING"
        : state.status === "FAILED" && state.attempts >= MAX_ATTEMPTS_PER_DAY && state.dayKey === tehranDayKey(now)
          ? "FAILED"
          : "WAITING";

  return {
    registered: runtimeState.started,
    status,
    nextRunAt: state.nextRunAt,
    lastAttemptAt: state.lastAttemptAt,
    lastSuccessAt: state.lastSuccessAt,
    dayKey: state.dayKey,
    attemptsToday: state.dayKey === tehranDayKey(now) ? state.attempts : 0,
    tickIntervalSeconds: TICK_INTERVAL_MS / 1000,
    dailyWindowTehran: (await getGrowthSetting("growthEngine.syncWindowTehran")) || "04:05",
    note:
      "زمان‌بند داخلی با شروع برنامه فعال می‌شود؛ نیازی به Cron هاست، کلید محرمانه یا تنظیم متغیر محیطی نیست.",
  };
}
