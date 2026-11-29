import { db } from "@/lib/db";
import { enqueueNotification, kickOutbox } from "./outbox";
import { renderEvent } from "./templates";
import { eventDef, EVENT_KEYS, type BotProvider, BOT_PROVIDERS } from "./types";

/**
 * Notification Event Service — the single entry point site services call.
 *
 * `notifyEvent()` is fire-and-forget and NEVER throws: a messenger outage
 * must not slow down or break registration, listings, payments or support.
 * Preferences are evaluated per provider; when no preference row exists the
 * catalog default applies.
 */

type NotifyInput = {
  eventKey: string;
  payload: Record<string, unknown>;
  /** Dedupe identity; defaults to a time bucket so repeats stay possible
   *  while identical double-fires are dropped. */
  dedupeKey?: string;
  /** Extra safety valve for noisy events (e.g. server errors). */
  maxPerMinute?: number;
};

const rateWindow: Map<string, number[]> = new Map();

function rateLimited(key: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const hits = (rateWindow.get(key) ?? []).filter((t) => now - t < 60_000);
  if (hits.length >= maxPerMinute) {
    rateWindow.set(key, hits);
    return true;
  }
  hits.push(now);
  rateWindow.set(key, hits);
  if (rateWindow.size > 200) {
    for (const [k, v] of rateWindow) if (v.every((t) => now - t > 60_000)) rateWindow.delete(k);
  }
  return false;
}

export async function notifyEvent(input: NotifyInput): Promise<void> {
  try {
    const { eventKey, payload, dedupeKey, maxPerMinute } = input;
    if (!EVENT_KEYS.has(eventKey)) return;
    if (maxPerMinute && rateLimited(eventKey, maxPerMinute)) return;

    const message = renderEvent(eventKey, { ...payload, at: payload.at ?? new Date().toISOString() });
    if (!message) return;

    const key =
      dedupeKey ??
      `${eventKey}:${new Date().toISOString().slice(0, 16)}`; // minute bucket

    for (const provider of BOT_PROVIDERS) {
      const pref = await db.botNotificationPreference.findUnique({
        where: { provider_eventKey: { provider, eventKey } },
      });
      const enabled = pref ? pref.enabled : eventDef(eventKey)?.defaultEnabled ?? true;
      if (!enabled) continue;
      await enqueueNotification({ provider, eventKey, dedupeKey: key, message });
    }
    kickOutbox();
  } catch (e) {
    console.error("[BOT_NOTIFY]", e);
  }
}

/** Convenience wrapper: notification payload with common fields. */
export function at(): string {
  return new Date().toISOString();
}
