import { db } from "@/lib/db";
import { sweepOutboxRetention } from "./outbox";
import { notifyEvent } from "./events";
import { expireStaleVerifications } from "@/server/services/verification";
import { sweepExpiries } from "@/server/services/properties";
import { runSavedSearches } from "@/server/services/hunter";
import { weeklyDigest } from "./digest";

/**
 * In-process background runner (no Redis, no extra worker process —
 * designed for single-node cPanel deployments with modest RAM/CPU).
 *
 * Started once per server process via src/instrumentation.ts:
 *  - every 30s: process due outbox rows
 *  - every 60min: unanswered-support sweep + history retention
 * All timers are unref'd so they never keep the process alive on shutdown.
 */

const OUTBOX_INTERVAL_MS = Number(process.env.BOT_OUTBOX_INTERVAL_MS ?? 30_000);
const SWEEP_INTERVAL_MS = 60 * 60_000;
/** Conversations without an agent reply for this long trigger the warning. */
const UNANSWERED_AFTER_MS = 30 * 60_000;

const state = { started: false, sweeping: false };

let unansweredWarnedAt = new Map<string, number>();
let lastSweepAt = 0;

function start() {
  if (state.started) return;
  state.started = true;

  const outboxTimer = setInterval(() => {
    void (async () => {
      try {
        const { kickOutbox } = await import("./outbox");
        kickOutbox();
      } catch { /* never crash the timer */ }
    })();
  }, OUTBOX_INTERVAL_MS);
  outboxTimer.unref?.();

  const sweepTimer = setInterval(() => {
    void runHourlySweep();
  }, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();

  // first pass shortly after boot
  setTimeout(() => {
    void (async () => {
      const { kickOutbox } = await import("./outbox");
      kickOutbox();
      await runHourlySweep();
    })();
  }, 5_000).unref?.();
}

async function runHourlySweep() {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS - 5_000) return;
  lastSweepAt = now;
  if (state.sweeping) return;
  state.sweeping = true;
  try {
    // 1) Unanswered support conversations (older than threshold, customer waiting)
    const unanswered = await db.supportConversation.findMany({
      where: {
        status: { not: "CLOSED" },
        unreadForAgent: { gt: 0 },
        lastMessageAt: { lt: new Date(now - UNANSWERED_AFTER_MS) },
      },
      select: {
        id: true, subject: true, guestName: true, lastMessageAt: true,
        user: { select: { fullName: true } },
      },
      take: 10,
      orderBy: { lastMessageAt: "asc" },
    }).catch(() => []);
    for (const conv of unanswered) {
      const bucket = Math.floor(now / (60 * 60_000)); // warn at most hourly per conversation
      if ((unansweredWarnedAt.get(conv.id) ?? 0) >= bucket) continue;
      unansweredWarnedAt.set(conv.id, bucket);
      await notifyEvent({
        eventKey: "SUPPORT_UNANSWERED_WARNING",
        payload: {
          conversationId: conv.id.slice(-8),
          subject: conv.subject || "بدون موضوع",
          userName: conv.user?.fullName || conv.guestName || "مشتری",
          summary: "این گفتگو بیش از ۳۰ دقیقه بدون پاسخ کارشناس مانده است.",
          lastMessageAt: conv.lastMessageAt?.toISOString(),
        },
        dedupeKey: `SUPPORT_UNANSWERED:${conv.id}:${bucket}`,
      });
    }
    if (unansweredWarnedAt.size > 500) unansweredWarnedAt = new Map();

    // 2) Retention for delivered history
    await sweepOutboxRetention(30);
      // Phase 1: keep listing expiry + verification validity honest
      await sweepExpiries().catch(() => {});
      await expireStaleVerifications().catch(() => {});
      // Phase 2: Property Hunter — notify saved searches about fresh listings
      await runSavedSearches().catch((e) => console.error("[HUNTER_SWEEP]", e));
      // Phase 5: weekly digest — only for chats with explicit opt-in (Saturdays)
      await weeklyDigest().catch((e) => console.error("[DIGEST]", e));
  } catch (e) {
    console.error("[BOT_SWEEP]", e);
  } finally {
    state.sweeping = false;
  }
}

/** Called from instrumentation.register() on server start (nodejs runtime). */
export function registerBotRunner() {
  if (process.env.NEXT_PHASE === "phase-production-build") return; // never during build
  if (process.env.BOT_RUNNER_DISABLED === "true") return;
  start();
}
