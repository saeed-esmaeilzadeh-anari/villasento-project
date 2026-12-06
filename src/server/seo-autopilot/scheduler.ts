import { db } from "@/lib/db";
import { getSetting, setSetting } from "@/server/settings";
import { runSeoAutopilot } from "./service";
import { isDueForDailyAudit, nextDailyRunInstant, tehranDayKey } from "./schedule";

/**
 * Fully autonomous internal scheduler for the SEO Autopilot.
 *
 * Requirements implemented here (Master requirement §2):
 *  - Starts automatically with the production Node.js server (via
 *    src/instrumentation.ts) — no cPanel Cron, no scheduler secret, no env var.
 *  - Runs an initial audit as soon as no successful audit exists.
 *  - Runs once per day at a fixed 03:15 Asia/Tehran window.
 *  - Survives restarts: due-ness is derived from persisted SQLite state (last
 *    successful run + per-day attempt ledger), never from a memory-only timer.
 *  - Missed runs recover automatically after downtime (last success older than
 *    today's Tehran day → due again).
 *  - Duplicate execution across processes is impossible: the scheduler only
 *    triggers `runSeoAutopilot`, whose claim/lease is enforced by unique
 *    SQLite constraints (idempotencyKey + activeKey) with compare-and-swap.
 *  - A second audit never starts while another audit is active.
 *  - Expired/abandoned locks recover through the existing 45-minute lease.
 *  - Every tick is fully guarded: no unhandled rejections, the website can
 *    never crash because of the scheduler.
 *  - Bounded work per tick, retry backoff, and graceful shutdown on SIGTERM /
 *    SIGINT (timers cleared, in-flight run finishes under its own timeouts).
 *
 * Environment protection:
 *  - Only runs with NODE_ENV === "production" in the Node.js runtime.
 *  - Never during `next build` (NEXT_PHASE === "phase-production-build").
 *  - Kill switch: SEO_SCHEDULER_DISABLED=true (documented, for tests/staging).
 *  - The first tick is delayed after boot so startup is never blocked.
 */

const TICK_INTERVAL_MS = 60_000;
const BOOT_DELAY_MS = 20_000;
const MAX_ATTEMPTS_PER_DAY = 3;
const RETRY_BACKOFF_MS = 30 * 60_000;

const SCHEDULER_STATE_KEY = "seoAutopilot.schedulerState";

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
    await setSetting(SCHEDULER_STATE_KEY, JSON.stringify(state));
  } catch {
    /* state is advisory; the DB run lease remains the source of truth */
  }
}

async function markError(state: SchedulerState, dayKey: string, message: string, now: Date): Promise<SchedulerState> {
  const attempts = state.dayKey === dayKey ? state.attempts + 1 : 1;
  const next: SchedulerState = {
    ...state,
    status: "FAILED",
    dayKey,
    attempts,
    lastAttemptAt: now.toISOString(),
    lastError: message.slice(0, 300),
  };
  await writeState(next);
  return next;
}

export type SchedulerTickDeps = {
  now?: Date;
  fetcher?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  /** Test hook: invoke the audit runner through this instead of the service. */
  runAudit?: typeof runSeoAutopilot;
};

export type SchedulerTickResult = {
  action: "IDLE" | "DISABLED" | "DUE" | "NOT_DUE" | "BACKOFF" | "ATTEMPTS_EXHAUSTED" | "RUNNING_ELSEWHERE" | "RUN_STARTED" | "ALREADY_COMPLETED" | "ERROR";
  reason?: string;
  dayKey?: string;
};

/**
 * One scheduler decision. Exported for tests; the interval only calls this
 * inside a catch-all guard.
 */
export async function runSchedulerTick(deps: SchedulerTickDeps = {}): Promise<SchedulerTickResult> {
  if (runtimeState.ticking) return { action: "IDLE", reason: "TICK_IN_PROGRESS" };
  runtimeState.ticking = true;
  try {
    const now = deps.now ?? new Date();
    const dayKey = tehranDayKey(now);

    // 1) Admin pause (explicit setting) wins over everything.
    const enabled = await getSetting("seoAutopilot.enabled");
    if (enabled === "false") {
      const state = await readState();
      if (state.status !== "PAUSED") {
        await writeState({ ...state, status: "PAUSED", nextRunAt: null });
      }
      return { action: "DISABLED", dayKey };
    }

    // 2) Due-ness from persisted SQLite evidence (restart/missed-run safe).
    //    Both the authoritative run history and the persisted scheduler state
    //    are considered so a restart can never lose the "already done today"
    //    decision.
    const [lastSuccessRow, stateBefore] = await Promise.all([
      db.seoAuditRun.findFirst({
        where: { status: "COMPLETED" },
        orderBy: { completedAt: "desc" },
        select: { completedAt: true },
      }),
      readState(),
    ]);
    const candidates = [
      lastSuccessRow?.completedAt ?? null,
      stateBefore.lastSuccessAt ? new Date(stateBefore.lastSuccessAt) : null,
    ].filter((value): value is Date => value instanceof Date && !Number.isNaN(value.getTime()));
    const lastSuccess = candidates.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const initialAudit = !lastSuccess;
    const due = isDueForDailyAudit(now, lastSuccess);
    if (!due) {
      const state = await readState();
      const nextRunAt = nextDailyRunInstant(now).toISOString();
      if (state.status !== "WAITING" || state.nextRunAt !== nextRunAt) {
        await writeState({ ...state, status: "WAITING", nextRunAt, lastError: null });
      }
      return { action: "NOT_DUE", reason: initialAudit ? undefined : "WINDOW_NOT_REACHED", dayKey };
    }

    // 3) Retry policy for the current Tehran day.
    const state = await readState();
    if (state.dayKey === dayKey) {
      if (state.attempts >= MAX_ATTEMPTS_PER_DAY) {
        return { action: "ATTEMPTS_EXHAUSTED", dayKey };
      }
      if (state.lastAttemptAt) {
        const elapsed = now.getTime() - new Date(state.lastAttemptAt).getTime();
        if (elapsed < RETRY_BACKOFF_MS) {
          return { action: "BACKOFF", dayKey };
        }
      }
    }

    // 4) Claim through the service — unique idempotency key + active-run lock
    //    make duplicate execution impossible across processes.
    const runAudit = deps.runAudit ?? runSeoAutopilot;
    try {
      const result = await runAudit({ trigger: "SCHEDULED", now, fetcher: deps.fetcher });
      if (result.skipped) {
        if (result.reason === "ALREADY_COMPLETED") {
          await writeState({
            ...(await readState()),
            status: "WAITING",
            dayKey,
            attempts: 0,
            lastSuccessAt: (result.run?.completedAt ?? now).toISOString?.() ?? now.toISOString(),
            lastError: null,
            nextRunAt: nextDailyRunInstant(now).toISOString(),
          });
          return { action: "ALREADY_COMPLETED", dayKey };
        }
        await writeState({ ...(await readState()), status: "RUNNING", dayKey, nextRunAt: null });
        return { action: "RUNNING_ELSEWHERE", reason: result.reason, dayKey };
      }

      await writeState({
        ...(await readState()),
        status: "WAITING",
        dayKey,
        attempts: 0,
        lastSuccessAt: (
          result.run?.completedAt instanceof Date ? result.run.completedAt : now
        ).toISOString(),
        lastError: null,
        nextRunAt: nextDailyRunInstant(now).toISOString(),
      });
      return { action: "RUN_STARTED", dayKey };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const next = await markError(await readState(), dayKey, message, now);
      if (initialAudit && next.attempts >= MAX_ATTEMPTS_PER_DAY) {
        await writeState({
          ...next,
          status: "FAILED",
          nextRunAt: nextDailyRunInstant(now).toISOString(),
        });
      }
      return { action: "ERROR", reason: message.slice(0, 200), dayKey };
    }
  } finally {
    runtimeState.ticking = false;
  }
}

async function safeTick(): Promise<void> {
  if (runtimeState.stopped) return;
  try {
    await runSchedulerTick();
  } catch (error) {
    // Absolute last-resort guard: the website must never crash because of the
    // scheduler, and interval callbacks must never produce unhandled
    // rejections.
    console.error("[SEO_SCHEDULER] tick failed:", error instanceof Error ? error.message : error);
  }
}

function bindGracefulShutdown(): void {
  if (runtimeState.listenersBound) return;
  runtimeState.listenersBound = true;
  const stop = (signal: string) => {
    stopScheduler();
    console.log(`[SEO_SCHEDULER] graceful shutdown on ${signal} — no further ticks are scheduled.`);
  };
  process.once("SIGTERM", () => stop("SIGTERM"));
  process.once("SIGINT", () => stop("SIGINT"));
}

/** Stops all timers without killing the process (graceful shutdown / tests). */
export function stopScheduler(): void {
  if (runtimeState.timer) {
    clearInterval(runtimeState.timer);
    runtimeState.timer = null;
  }
  runtimeState.stopped = true;
}

/**
 * Called from src/instrumentation.ts on production server boot.
 * Never throws, never delays startup: the first tick runs BOOT_DELAY_MS later.
 *
 * Safety gate: the scheduler only arms when the canonical site origin is
 * explicitly configured (NEXT_PUBLIC_SITE_URL). This is a documented required
 * production variable. Spawned local/test servers (which run with
 * NODE_ENV=production but no configured origin) stay passive and never start
 * crawling the real production website by accident.
 */
export function registerSeoScheduler(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return; // never during build
  if (process.env.NODE_ENV !== "production") return; // dev/test protection
  if (process.env.SEO_SCHEDULER_DISABLED === "true") return; // explicit kill switch
  if (!process.env.NEXT_PUBLIC_SITE_URL?.trim()) return; // only explicit production origins
  if (runtimeState.started) return; // singleton per process
  runtimeState.started = true;

  bindGracefulShutdown();

  const bootDelay = setTimeout(() => {
    runtimeState.timer = setInterval(() => void safeTick(), TICK_INTERVAL_MS);
    runtimeState.timer.unref?.();
    void safeTick();
  }, BOOT_DELAY_MS);
  bootDelay.unref?.();
  console.log(
    "[SEO_SCHEDULER] internal scheduler armed — daily window 03:15 Asia/Tehran, " +
      "first check in " + Math.round(BOOT_DELAY_MS / 1000) + "s, no Cron or secret required.",
  );
}

/** Live scheduler status for the admin dashboard. */
export async function getSchedulerStatus(): Promise<{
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
  const activeRun = await db.seoAuditRun.findFirst({
    where: { status: "RUNNING", activeKey: { not: null } },
    select: { id: true, startedAt: true },
  });
  const now = new Date();
  const status: SchedulerStatus =
    state.status === "PAUSED" || (await getSetting("seoAutopilot.enabled")) === "false"
      ? "PAUSED"
      : activeRun
        ? "RUNNING"
        : state.status === "FAILED" && state.attempts >= MAX_ATTEMPTS_PER_DAY && state.dayKey === tehranDayKey(now)
          ? "FAILED"
          : "WAITING";

  return {
    registered: runtimeState.started,
    status,
    nextRunAt: status === "PAUSED" ? null : (state.nextRunAt ?? nextDailyRunInstant(now).toISOString()),
    lastAttemptAt: state.lastAttemptAt,
    lastSuccessAt: state.lastSuccessAt,
    dayKey: state.dayKey,
    attemptsToday: state.dayKey === tehranDayKey(now) ? state.attempts : 0,
    tickIntervalSeconds: TICK_INTERVAL_MS / 1000,
    dailyWindowTehran: "03:15",
    note:
      "زمان‌بند داخلی با شروع برنامه فعال می‌شود؛ نیازی به Cron هاست، کلید محرمانه یا تنظیم متغیر محیطی نیست.",
  };
}
