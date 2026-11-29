import { db } from "@/lib/db";
import { providerTokenIfAny, getProviderConfig, adapterFor } from "./config";
import { BOT_PROVIDERS, type BotMessage, type BotProvider } from "./types";

/**
 * Outbox pattern: notifications are persisted first (fast, never blocks or
 * breaks the main site flow) and delivered by a background processor with
 * exponential-backoff retries. Every message has a per-provider dedupe key so
 * the exact same event is never delivered twice.
 */

const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 30 * 60_000;
const BATCH_SIZE = 20;

export type EnqueueResult = { queued: boolean; chatIds: number };

/** Insert one outbox row per bound chat (dedupe: provider+dedupeKey+chatId). */
export async function enqueueNotification(opts: {
  provider: BotProvider;
  eventKey: string;
  dedupeKey: string;
  message: BotMessage | null;
}): Promise<EnqueueResult> {
  const { provider, eventKey, dedupeKey, message } = opts;
  // NOTE: catalog validation happens in events.ts; the outbox itself accepts
  // any event key (test messages, command replies, …).
  if (!message) return { queued: false, chatIds: 0 };

  const config = await getProviderConfig(provider);
  if (!config.enabled || !config.tokenEnc) return { queued: false, chatIds: 0 };

  const chats = await db.botChatBinding.findMany({
    where: { provider, status: "ACTIVE" },
    select: { chatId: true },
  });
  if (!chats.length) return { queued: false, chatIds: 0 };

  const payloadJson = JSON.stringify(message);
  let queued = 0;
  for (const { chatId } of chats) {
    const created = await db.botOutbox
      .create({
        data: {
          provider,
          eventKey,
          dedupeKey: `${dedupeKey}:${chatId}`,
          chatId,
          messageJson: payloadJson,
        },
      })
      .catch(() => null); // duplicate dedupe key → skip silently
    if (created) queued++;
  }
  return { queued: queued > 0, chatIds: queued };
}

// ─────────────────────── Background processor ───────────────────────

let processing = false;
let rerunQueued = false;

/** Kick an immediate (non-blocking) processing cycle. Kicks arriving while a
 *  cycle is running are remembered and answered with a trailing rerun, so
 *  freshly enqueued rows never wait for the next timer tick. */
export function kickOutbox() {
  if (processing) {
    rerunQueued = true;
    return;
  }
  processing = true;
  void processOutbox()
    .catch((e) => console.error("[BOT_OUTBOX_TICK]", e))
    .finally(() => {
      processing = false;
      if (rerunQueued) {
        rerunQueued = false;
        kickOutbox();
      }
    });
}

/**
 * Process due outbox rows for every provider. Returns a small summary.
 * Errors never escape — delivery problems are recorded on the row.
 */
export async function processOutbox(): Promise<{ sent: number; failed: number; skipped: number }> {
  const summary = { sent: 0, failed: 0, skipped: 0 };
  const now = new Date();

  for (const provider of BOT_PROVIDERS) {
    const config = await getProviderConfig(provider);

    // Claim due rows atomically (SQLite serializes writers; this is also
    // safe against two app instances racing on the same rows).
    const due = await db.botOutbox.findMany({
      where: { provider, status: "PENDING", nextAttemptAt: { lte: now } },
      orderBy: { createdAt: "asc" },
      take: BATCH_SIZE,
      select: { id: true },
    });
    if (!due.length) continue;

    const claimed = await db.botOutbox.updateMany({
      where: { id: { in: due.map((r) => r.id) }, status: "PENDING" },
      data: { status: "SENDING" },
    });
    if (!claimed.count) continue;

    const rows = await db.botOutbox.findMany({
      where: { id: { in: due.map((r) => r.id) }, status: "SENDING" },
      orderBy: { createdAt: "asc" },
    });

    // Provider disabled or unconfigured → park the rows as SKIPPED.
    if (!config.enabled || !config.tokenEnc) {
      await db.botOutbox.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: {
          status: "SKIPPED",
          lastError: !config.tokenEnc
            ? "توکن ربات ذخیره نشده است"
            : config.enabled
              ? "ردیف تکراری"
              : "ربات غیرفعال است",
        },
      });
      summary.skipped += rows.length;
      continue;
    }

    const token = await providerTokenIfAny(provider);
    if (!token) {
      await db.botOutbox.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { status: "SKIPPED", lastError: "توکن بازیابی نشد (کلید رمزنگاری تغییر کرده؟)" },
      });
      summary.skipped += rows.length;
      continue;
    }

    const bot = adapterFor(provider);

    for (const row of rows) {
      let message: BotMessage & { chatId?: string };
      try {
        message = JSON.parse(row.messageJson) as BotMessage;
      } catch {
        await db.botOutbox.update({
          where: { id: row.id },
          data: { status: "FAILED", lastError: "قالب پیام مخدوش بود" },
        });
        summary.failed++;
        continue;
      }
      if (!message.chatId && !row.chatId) {
        await db.botOutbox.update({
          where: { id: row.id },
          data: { status: "FAILED", lastError: "شناسه چت گم شده بود" },
        });
        summary.failed++;
        continue;
      }
      const chatId = row.chatId ?? message.chatId!;

      const result = await bot.send(token, { ...message, chatId });
      const attempts = row.attempts + 1;

      if (result.ok) {
        await db.botOutbox.update({
          where: { id: row.id },
          data: { status: "SENT", attempts, sentAt: new Date(), lastError: null },
        });
        summary.sent++;
        continue;
      }

      const canRetry = result.retryable && attempts < row.maxAttempts;
      await db.botOutbox.update({
        where: { id: row.id },
        data: {
          status: canRetry ? "PENDING" : "FAILED",
          attempts,
          lastError: result.error.slice(0, 500),
          nextAttemptAt: canRetry
            ? new Date(Date.now() + Math.min(BACKOFF_BASE_MS * 2 ** (attempts - 1), BACKOFF_MAX_MS))
            : row.nextAttemptAt,
        },
      });
      if (canRetry) summary.skipped++; // deferred, not lost
      else summary.failed++;
    }
  }

  return summary;
}

/** Delete delivered history older than N days (keeps failures longer). */
export async function sweepOutboxRetention(days = 30): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const old = await db.botOutbox.deleteMany({
    where: { status: "SENT", sentAt: { lt: cutoff } },
  });
  return old.count;
}
