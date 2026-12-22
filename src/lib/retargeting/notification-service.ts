import { db } from "@/lib/db";
import { getRetargetingSettings } from "./config";
import { canNotifyPush, getPreference, withinQuietHours } from "./consent-service";
import { renderTemplate } from "./template-service";
import { resolveActivePushProvider } from "./config";
import { sendWebPush } from "./providers/webpush";
import { sendFcm } from "./providers/fcm";
import { sendOneSignal } from "./providers/onesignal";
import { sendTelegram } from "./providers/telegram";
import { sendBale } from "./providers/bale";
import {
  buildDedupeKey,
  maskTarget,
  sanitizeNotificationUrl,
  type PushNotificationPayload,
} from "./types";

/**
 * Unified notification service — THE single entry point for every
 * retargeting notification. All channels (Web Push, Telegram, Bale, in-app)
 * share one consent gate, one preference gate, one dedupe ledger
 * (RetargetingDelivery.dedupeKey UNIQUE) and one frequency control.
 *
 * Provider-specific behavior lives exclusively in the provider adapters;
 * business flows never call providers directly.
 */

export type NotifyRequest = {
  userId: string;
  eventKey: string; // scenario key (price_drop, campaign_generic, …)
  templateKey: string;
  vars?: Record<string, string>;
  fallback?: { title: string; body: string; url?: string };
  listingId?: string | null;
  regionId?: string | null;
  campaignId?: string | null; // RetargetingCampaign.id (internal)
  campaignIdShort?: string | null; // public short id (GA4 utm_campaign)
  channels?: Array<"PUSH" | "TELEGRAM" | "BALE" | "IN_APP">; // default: all enabled
  /** "daily" dedupe window for recurring triggers, "once" for campaigns. */
  dedupeWindow?: "once" | "daily";
};

export type NotifyResult = {
  delivered: Record<string, boolean>;
  skipped: Record<string, string>;
};

/** Persist one delivery row — idempotent: unique dedupeKey absorbs duplicates. */
async function createDelivery(record: {
  campaignId?: string | null;
  channel: string;
  provider: string;
  userId: string;
  targetMask: string | null;
  eventKey: string;
  dedupeKey: string;
  payload?: unknown;
}): Promise<{ ok: boolean; duplicate: boolean }> {
  const created = await db.retargetingDelivery.create({
    data: {
      campaignId: record.campaignId ?? null,
      channel: record.channel,
      provider: record.provider,
      userId: record.userId,
      targetMask: record.targetMask,
      eventKey: record.eventKey,
      dedupeKey: record.dedupeKey,
      status: "QUEUED",
      payload: JSON.stringify(record.payload ?? {}),
    },
  }).catch(() => null);
  return created ? { ok: true, duplicate: false } : { ok: false, duplicate: true };
}

async function markDelivery(
  dedupeKey: string,
  patch: { status?: string; error?: string | null; providerMessageId?: string | null; sentAt?: Date; retries?: { increment: number } }
) {
  await db.retargetingDelivery.updateMany({ where: { dedupeKey }, data: patch }).catch(() => {});
}

/** Frequency control: max N retargeting deliveries per user per Tehran day. */
async function frequencyCapOk(userId: string, capPerDay: number): Promise<boolean> {
  if (capPerDay <= 0) return true;
  const start = new Date();
  start.setUTCHours(20, 30, 0, 0); // 00:00 Tehran ≈ 20:30 UTC (standard time)
  start.setUTCDate(start.getUTCDate() - 1);
  const count = await db.retargetingDelivery.count({
    where: { userId, createdAt: { gte: start }, status: { in: ["QUEUED", "SENT"] } },
  });
  return count < capPerDay;
}

/** Deactivate dead subscriptions after a provider reports an invalid target. */
async function deactivateSubscription(endpoint: string, reason: string) {
  await db.pushSubscription.updateMany({
    where: { endpoint },
    data: { isActive: false, lastError: reason.slice(0, 200), lastErrorAt: new Date() },
  }).catch(() => {});
}

/** Deliver one Web Push notification through the ACTIVE provider. */
async function deliverPush(
  userId: string,
  payload: PushNotificationPayload,
  opts: { dedupeKey: string; campaignId?: string | null }
): Promise<{ ok: boolean; reason?: string }> {
  const provider = await resolveActivePushProvider();
  if (!provider) return { ok: false, reason: "no-active-provider" };
  const subs = await db.pushSubscription.findMany({
    where: { userId, provider: provider.toUpperCase(), isActive: true },
  });
  if (!subs.length) return { ok: false, reason: "no-subscription" };

  let anyOk = false;
  for (const sub of subs) {
    const dedupeKey = `${opts.dedupeKey}:${sub.endpoint.slice(-24)}`;
    const gate = await createDelivery({
      campaignId: opts.campaignId ?? null,
      channel: "PUSH",
      provider: provider.toUpperCase(),
      userId,
      targetMask: maskTarget(sub.endpoint),
      eventKey: payload.eventKey,
      dedupeKey,
      payload,
    });
    if (gate.duplicate) continue; // already delivered through this exact target

    const outcome = provider === "fcm"
      ? await sendFcm(sub.endpoint, payload)
      : provider === "onesignal"
        ? await sendOneSignal([sub.endpoint], payload)
        : await sendWebPush({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, payload);

    if (outcome.ok) {
      anyOk = true;
      await markDelivery(dedupeKey, { status: "SENT", sentAt: new Date(), providerMessageId: outcome.providerMessageId ?? null });
    } else {
      await markDelivery(dedupeKey, {
        status: outcome.invalidTarget ? "INVALID" : outcome.retryable ? "QUEUED" : "FAILED",
        error: outcome.error,
        retries: { increment: 1 },
      });
      if (outcome.invalidTarget) await deactivateSubscription(sub.endpoint, outcome.error);
    }
  }
  return anyOk ? { ok: true } : { ok: false, reason: "provider-failed" };
}

/** Notify ONE user across the requested channels with all gates enforced. */
export async function notifyUser(req: NotifyRequest): Promise<NotifyResult> {
  const settings = await getRetargetingSettings();
  const result: NotifyResult = { delivered: {}, skipped: {} };
  const channels = req.channels ?? ["PUSH", "TELEGRAM", "BALE", "IN_APP"];

  // Single render for all channels (template service sanitizes + escapes).
  const rendered = await renderTemplate(req.templateKey, req.vars ?? {}, req.fallback);

  // Global frequency control (per Tehran day).
  if (!(await frequencyCapOk(req.userId, settings.frequencyCapPerDay))) {
    result.skipped.frequency = "سقف ارسال روزانه پر است";
    return result;
  }
  if (await withinQuietHours(req.userId)) {
    result.skipped.quietHours = "ساعات سکوت کاربر";
    return result;
  }

  const prefs = await getPreference(req.userId);
  const userDayKey = buildDedupeKey(req.eventKey, req.userId, req.dedupeWindow ?? "daily");

  // ── Web Push ──
  if (channels.includes("PUSH")) {
    if (!prefs.push) result.skipped.push = "کاربر وب‌پوش را فعال نکرده است";
    else if (!(await canNotifyPush({ userId: req.userId }))) result.skipped.push = "رضایت وب‌پوش معتبر نیست";
    else {
      const push = await deliverPush(req.userId, {
        title: rendered.title,
        body: rendered.body,
        url: rendered.url,
        eventKey: req.eventKey,
        campaignId: req.campaignIdShort ?? undefined,
        notificationChannel: (await resolveActivePushProvider())?.toUpperCase(),
      }, { dedupeKey: userDayKey, campaignId: req.campaignId ?? null });
      result.delivered.push = push.ok;
      if (!push.ok && push.reason) result.skipped.push = push.reason;
    }
  }

  // ── Telegram ──
  if (channels.includes("TELEGRAM")) {
    if (!prefs.telegram) result.skipped.telegram = "اشتراک تلگرام فعال نیست";
    else {
      const tg = await sendTelegram({
        userId: req.userId,
        eventKey: req.eventKey,
        dedupeKey: userDayKey,
        notification: { title: rendered.title, body: rendered.body, url: rendered.url, campaignId: req.campaignIdShort ?? undefined },
      });
      result.delivered.telegram = tg.queued;
      if (!tg.queued && tg.reason) result.skipped.telegram = tg.reason;
    }
  }

  // ── Bale ──
  if (channels.includes("BALE")) {
    if (!prefs.bale) result.skipped.bale = "اشتراک بله فعال نیست";
    else {
      const bl = await sendBale({
        userId: req.userId,
        eventKey: req.eventKey,
        dedupeKey: userDayKey,
        notification: { title: rendered.title, body: rendered.body, url: rendered.url, campaignId: req.campaignIdShort ?? undefined },
      });
      result.delivered.bale = bl.queued;
      if (!bl.queued && bl.reason) result.skipped.bale = bl.reason;
    }
  }

  // ── In-app (Notification model — the site bell) ──
  if (channels.includes("IN_APP") && prefs.inApp && settings.inAppEnabled) {
    const inAppKey = `${userDayKey}:inapp`;
    const gate = await createDelivery({
      campaignId: req.campaignId ?? null,
      channel: "IN_APP",
      provider: "IN_APP",
      userId: req.userId,
      targetMask: null,
      eventKey: req.eventKey,
      dedupeKey: inAppKey,
      payload: { url: rendered.url },
    });
    if (!gate.duplicate) {
      await db.notification.create({
        data: {
          userId: req.userId,
          type: "RETARGETING",
          title: rendered.title.replace(/<[^>]+>/g, ""),
          body: rendered.body.replace(/<[^>]+>/g, ""),
          link: sanitizeNotificationUrl(rendered.url),
        },
      }).catch(() => {});
      await markDelivery(inAppKey, { status: "SENT", sentAt: new Date() });
      result.delivered.inApp = true;
    }
  }

  // Campaign counters
  if (req.campaignId) {
    const sent = Object.values(result.delivered).filter(Boolean).length;
    if (sent > 0) {
      await db.retargetingCampaign.update({
        where: { id: req.campaignId },
        data: { sentCount: { increment: 1 } },
      }).catch(() => {});
    }
  }

  return result;
}

// ───────────────────── Business-event triggers (6 scenarios) ─────────────────────

/**
 * Trigger helpers — business services call these (fire-and-forget safe to
 * wrap in void). Every trigger re-checks consent/preferences internally.
 */

/** A listing was published → region favoriters + saved-search matches. */
export async function triggerListingPublished(listing: {
  id: string; code: string; title: string; regionId: string | null; cityId: string | null;
  transactionType: string; type: string; regionName?: string | null;
}) {
  const { usersMatchingSavedSearch } = await import("./audience-service");
  const savedSearchUsers = await usersMatchingSavedSearch({
    regionId: listing.regionId, cityId: listing.cityId,
    transactionType: listing.transactionType, type: listing.type,
  }).catch(() => [] as string[]);
  const favoriters = listing.regionId
    ? (await db.favorite.findMany({
        where: { property: { regionId: listing.regionId, status: "PUBLISHED" } },
        select: { userId: true }, distinct: ["userId"],
      })).map((f) => f.userId)
    : [];
  const targets = [...new Set([...savedSearchUsers, ...favoriters])];
  for (const userId of targets) {
    const viaSavedSearch = savedSearchUsers.includes(userId);
    await notifyUser({
      userId,
      eventKey: viaSavedSearch ? "saved_search_match" : "new_listing_in_region",
      templateKey: viaSavedSearch ? "saved_search_match" : "new_listing_in_region",
      vars: { title: listing.title, region: listing.regionName ?? "", code: listing.code },
      listingId: listing.id,
      regionId: listing.regionId,
      channels: ["PUSH", "TELEGRAM", "BALE", "IN_APP"],
      dedupeWindow: "once",
    }).catch(() => {});
  }
  return targets.length;
}

/** Price dropped on a favorited listing → its favoriters. */
export async function triggerPriceDrop(listing: {
  id: string; code: string; title: string; priceLabel: string;
}) {
  const favoriters = (await db.favorite.findMany({
    where: { propertyId: listing.id },
    select: { userId: true },
  })).map((f) => f.userId);
  for (const userId of favoriters) {
    await notifyUser({
      userId,
      eventKey: "price_drop",
      templateKey: "price_drop",
      vars: { title: listing.title, price: listing.priceLabel, code: listing.code },
      listingId: listing.id,
      channels: ["PUSH", "TELEGRAM", "BALE", "IN_APP"],
      dedupeWindow: "once",
    }).catch(() => {});
  }
  return favoriters.length;
}

/** A listing was meaningfully updated → users with leads/favorites on it. */
export async function triggerListingUpdated(listing: { id: string; code: string; title: string }) {
  const favoriters = (await db.favorite.findMany({
    where: { propertyId: listing.id }, select: { userId: true },
  })).map((f) => f.userId);
  for (const userId of favoriters) {
    await notifyUser({
      userId,
      eventKey: "listing_update",
      templateKey: "listing_update",
      vars: { title: listing.title, code: listing.code },
      listingId: listing.id,
      channels: ["PUSH", "IN_APP"],
      dedupeWindow: "daily",
    }).catch(() => {});
  }
  return favoriters.length;
}

/** Host left a listing submission incomplete → gentle completion nudge. */
export async function triggerIncompleteSubmission(userId: string, draftTitle: string) {
  return notifyUser({
    userId,
    eventKey: "incomplete_submission",
    templateKey: "incomplete_submission",
    vars: { title: draftTitle },
    channels: ["PUSH", "IN_APP"],
    dedupeWindow: "daily",
  }).catch(() => ({ delivered: {}, skipped: { error: "failed" } }));
}

/** Related-listing recommendation (based on the user's own view history). */
export async function triggerRecommendation(userId: string, listing: {
  id: string; code: string; title: string; regionName?: string | null;
}) {
  return notifyUser({
    userId,
    eventKey: "recommendation",
    templateKey: "recommendation",
    vars: { title: listing.title, region: listing.regionName ?? "", code: listing.code },
    listingId: listing.id,
    channels: ["PUSH", "IN_APP"],
    dedupeWindow: "daily",
  });
}
