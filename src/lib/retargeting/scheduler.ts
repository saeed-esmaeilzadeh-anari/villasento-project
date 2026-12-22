import { db } from "@/lib/db";
import { getRetargetingSettings } from "./config";
import { tehranMinutesOfDay } from "@/server/seo-autopilot/schedule";
import { runDueCampaigns } from "./campaign-service";
import { ensureBuiltinAudiences } from "./audience-service";
import { ensureDefaultTemplates } from "./template-service";
import { triggerIncompleteSubmission } from "./notification-service";
import { getSetting, setSetting } from "@/server/settings";

/**
 * Self-managed scheduler for Smart Retargeting — same architecture and
 * guarantees the SEO Autopilot and Growth Engine already trust in production:
 *  - starts with the Node.js server via src/instrumentation.ts (no Cron, no
 *    scheduler secret, no extra env var);
 *  - fixed daily window in Asia/Tehran (default 09:25, admin-configurable);
 *  - due-ness derives from persisted SQLite state, restarts never lose the
 *    "already done today" decision;
 *  - kill switch via retargeting.schedulerEnabled setting and
 *    RETARGETING_SCHEDULER_DISABLED env.
 *
 * Daily duties: run due scheduled campaigns, seed builtin audiences +
 * templates, nudge abandoned listing drafts (scenario ④) and sweep invalid
 * push subscriptions / old delivery rows.
 */

const TICK_INTERVAL_MS = 60_000;
const BOOT_DELAY_MS = 20_000;
const SCHEDULER_STATE_KEY = "retargeting.schedulerState";

type SchedulerState = {
  status: "WAITING" | "RUNNING" | "PAUSED" | "OFF" | "FAILED";
  dayKey: string | null;
  lastRunAt: string | null;
  lastError: string | null;
};

const DEFAULT_STATE: SchedulerState = { status: "OFF", dayKey: null, lastRunAt: null, lastError: null };

const runtimeState = { started: false, ticking: false, stopped: false, timer: null as ReturnType<typeof setInterval> | null };

async function readState(): Promise<SchedulerState> {
  try {
    const raw = await getSetting(SCHEDULER_STATE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    return { ...DEFAULT_STATE, ...(JSON.parse(raw) as Partial<SchedulerState>) };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

async function writeState(state: SchedulerState): Promise<void> {
  await setSetting(SCHEDULER_STATE_KEY, JSON.stringify(state)).catch(() => {});
}

/** Deactivate push subscriptions that providers flagged invalid, purge old rows. */
export async function sweepRetargetingData(): Promise<{ subs: number; deliveries: number }> {
  const cutoff = new Date(Date.now() - 30 * 86_400_000);
  const stale = await db.pushSubscription.deleteMany({
    where: { isActive: false, updatedAt: { lt: cutoff } },
  });
  const oldDeliveries = await db.retargetingDelivery.deleteMany({
    where: { status: { in: ["SENT", "CLICKED"] }, sentAt: { lt: cutoff } },
  });
  return { subs: stale.count, deliveries: oldDeliveries.count };
}

/** Nudge hosts whose listing drafts sat incomplete for 3+ days (scenario ④). */
async function sweepIncompleteSubmissions(): Promise<number> {
  const cutoff = new Date(Date.now() - 3 * 86_400_000);
  const drafts = await db.property.findMany({
    where: { status: "DRAFT", updatedAt: { lt: cutoff }, host: { isBlocked: false } },
    select: { id: true, hostId: true, title: true },
    take: 50,
  });
  let nudged = 0;
  for (const draft of drafts) {
    try {
      await triggerIncompleteSubmission(draft.hostId, draft.title);
      nudged++;
    } catch { /* per-draft isolation */ }
  }
  return nudged;
}

async function dailyDuties(dayKey: string): Promise<void> {
  await ensureBuiltinAudiences();
  await ensureDefaultTemplates();
  const campaigns = await runDueCampaigns();
  const incomplete = await sweepIncompleteSubmissions().catch(() => 0);
  const sweep = await sweepRetargetingData();
  if (campaigns.ran.length || sweep.subs || sweep.deliveries || incomplete) {
    console.log(`[RETARGETING_SCHEDULER] ${dayKey}: campaigns=${campaigns.ran.length} incompleteNudges=${incomplete} sweep=${JSON.stringify(sweep)}`);
  }
}

async function tick(): Promise<void> {
  const settings = await getRetargetingSettings();
  if (!settings.schedulerEnabled || process.env.RETARGETING_SCHEDULER_DISABLED === "true") {
    const state = await readState();
    if (state.status !== "OFF") await writeState({ ...state, status: "OFF" });
    return;
  }
  const now = new Date();
  const minutes = tehranMinutesOfDay(now);
  const windowStart = settings.schedulerHour * 60 + settings.schedulerMinute;
  if (minutes < windowStart) return; // before today's window

  const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(now);
  const state = await readState();
  if (state.dayKey === dayKey && state.status === "WAITING") return; // done today

  await writeState({ status: "RUNNING", dayKey, lastRunAt: now.toISOString(), lastError: null });
  try {
    await dailyDuties(dayKey);
    await writeState({ status: "WAITING", dayKey, lastRunAt: new Date().toISOString(), lastError: null });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[RETARGETING_SCHEDULER_TICK]", message);
    await writeState({ status: "FAILED", dayKey: null, lastRunAt: new Date().toISOString(), lastError: message.slice(0, 300) });
  }
}

/** Register with instrumentation — production Node runtime only, never build. */
export function registerRetargetingScheduler(): void {
  if (runtimeState.started) return;
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  runtimeState.started = true;
  const timer = setInterval(() => {
    if (runtimeState.ticking || runtimeState.stopped) return;
    runtimeState.ticking = true;
    void tick().catch((e) => console.error("[RETARGETING_SCHEDULER]", e))
      .finally(() => { runtimeState.ticking = false; });
  }, TICK_INTERVAL_MS);
  timer.unref?.();
  runtimeState.timer = timer;
  const stop = () => {
    runtimeState.stopped = true;
    if (runtimeState.timer) clearInterval(runtimeState.timer);
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  setTimeout(() => void tick().catch(() => {}), BOOT_DELAY_MS).unref?.();
  console.log("[RETARGETING_SCHEDULER] registered");
}
