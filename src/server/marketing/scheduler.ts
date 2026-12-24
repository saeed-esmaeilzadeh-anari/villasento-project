/**
 * Marketing queue scheduler — background ticker registered from
 * src/instrumentation.ts (same pattern as the retargeting / SEO / growth
 * schedulers: production Node runtime only, never during `next build`,
 * self-guarded, DB-level safety via status filters and atomic claims).
 *
 * Every 60s: due scheduled campaigns activate, then processQueue() runs.
 * Real sends additionally require:
 *   - campaign.approvedById (explicit admin approval), and
 *   - marketing.queue.realSendEnabled (SUPER_ADMIN-controlled master switch).
 */

import { processQueue } from "./queue.ts";
import { runSchedulerTick } from "./campaigns.ts";

const TICK_INTERVAL_MS = 60_000;
const BOOT_DELAY_MS = 45_000;

const state = { started: false, ticking: false, stopped: false, timer: undefined as ReturnType<typeof setInterval> | undefined };

async function tick(): Promise<void> {
  try {
    await runSchedulerTick();
  } catch (e) {
    console.error("[MARKETING_SCHEDULER] campaign tick failed:", e);
  }
  try {
    const result = await processQueue(new Date());
    if (result.processed > 0 || result.reason) {
      console.log("[MARKETING_QUEUE]", JSON.stringify(result));
    }
  } catch (e) {
    console.error("[MARKETING_QUEUE] tick failed:", e);
  }
}

export function registerMarketingQueue(): void {
  if (state.started) return;
  // Never in build/edge; never in test runs; dev requires explicit opt-in.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV !== "production" && process.env.MARKETING_QUEUE_ALLOW_DEV !== "true") return;
  if (process.env.MARKETING_QUEUE_DISABLED === "1") return;

  state.started = true;
  const timer = setInterval(() => {
    if (state.ticking || state.stopped) return;
    state.ticking = true;
    void tick().catch((e) => console.error("[MARKETING_SCHEDULER]", e))
      .finally(() => { state.ticking = false; });
  }, TICK_INTERVAL_MS);
  timer.unref?.();
  state.timer = timer;
  const stop = () => {
    state.stopped = true;
    if (state.timer) clearInterval(state.timer);
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  setTimeout(() => void tick().catch(() => {}), BOOT_DELAY_MS).unref?.();
  console.log("[MARKETING_SCHEDULER] registered");
}
