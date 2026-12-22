import { db } from "@/lib/db";
import { badRequest } from "@/server/http";
import { getRetargetingSettings } from "./config";
import { sanitizeNotificationUrl } from "./types";

/**
 * Consent + preference service — the gatekeeper of the whole retargeting
 * stack. NOTHING is ever sent to a user without:
 *   1. a consent row (audit trail) — anonymous push additionally requires the
 *      retargeting.anonymousPush setting,
 *   2. an explicit per-channel opt-in in NotificationPreference
 *      (in-app is the only default-on channel; it is part of the product).
 *
 * Telegram and Bale have fully independent opt-ins (a user may subscribe to
 * Telegram and never Bale and vice versa).
 */

export type NotificationPreferenceShape = {
  push: boolean;
  telegram: boolean;
  bale: boolean;
  inApp: boolean;
  categories: string;
  quietStart: number | null;
  quietEnd: number | null;
};

const DEFAULT_PREFS: NotificationPreferenceShape = {
  push: false, telegram: false, bale: false, inApp: true,
  categories: "ALL", quietStart: null, quietEnd: null,
};

export async function getPreference(userId: string): Promise<NotificationPreferenceShape> {
  const row = await db.notificationPreference.findUnique({ where: { userId } });
  if (!row) return { ...DEFAULT_PREFS };
  return {
    push: row.push,
    telegram: row.telegram,
    bale: row.bale,
    inApp: row.inApp,
    categories: row.categories,
    quietStart: row.quietStart ?? null,
    quietEnd: row.quietEnd ?? null,
  };
}

export async function updatePreference(
  userId: string,
  patch: Partial<NotificationPreferenceShape>
): Promise<NotificationPreferenceShape> {
  const clampHour = (v: number | null | undefined) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(23, Math.max(0, Math.trunc(v))) : null;
  const categories = ["ALL", "LISTINGS", "PRICE", "BOOKINGS"].includes(patch.categories ?? "")
    ? (patch.categories as string)
    : undefined;
  const data = {
    push: patch.push,
    telegram: patch.telegram,
    bale: patch.bale,
    inApp: patch.inApp,
    ...(categories ? { categories } : {}),
    quietStart: clampHour(patch.quietStart),
    quietEnd: clampHour(patch.quietEnd),
  };
  const row = await db.notificationPreference.upsert({
    where: { userId },
    create: { userId, ...data, inApp: data.inApp ?? true },
    update: data,
  });
  // Push opt-in always writes/refreshes the consent ledger too.
  if (row.push) {
    await db.retargetingConsent.updateMany({
      where: { userId, revokedAt: null },
      data: { pushOptIn: true },
    });
  }
  return {
    push: row.push, telegram: row.telegram, bale: row.bale, inApp: row.inApp,
    categories: row.categories, quietStart: row.quietStart ?? null, quietEnd: row.quietEnd ?? null,
  };
}

/** Grant (or refresh) a consent row — the audit trail of the whole stack. */
export async function grantConsent(opts: {
  userId?: string | null;
  anonymousId?: string | null;
  pushOptIn?: boolean;
  ip?: string | null;
  userAgent?: string | null;
}) {
  const { userId, anonymousId } = opts;
  if (!userId && !anonymousId) throw badRequest("برای ثبت رضایت، شناسه کاربر یا مرورگر لازم است");
  const existing = userId
    ? await db.retargetingConsent.findFirst({ where: { userId, revokedAt: null }, orderBy: { grantedAt: "desc" } })
    : anonymousId
      ? await db.retargetingConsent.findFirst({ where: { anonymousId, userId: null, revokedAt: null }, orderBy: { grantedAt: "desc" } })
      : null;
  if (existing) {
    await db.retargetingConsent.update({
      where: { id: existing.id },
      data: {
        pushOptIn: opts.pushOptIn ?? existing.pushOptIn,
        ip: opts.ip?.slice(0, 60) ?? null,
        userAgent: opts.userAgent?.slice(0, 200) ?? null,
      },
    });
    return existing.id;
  }
  const row = await db.retargetingConsent.create({
    data: {
      userId: userId ?? null,
      anonymousId: anonymousId ?? null,
      baseConsent: true,
      pushOptIn: opts.pushOptIn ?? false,
      ip: opts.ip?.slice(0, 60) ?? null,
      userAgent: opts.userAgent?.slice(0, 200) ?? null,
    },
  });
  return row.id;
}

/** Revoke consent: deactivates push subscriptions and clears push/messenger opt-ins. */
export async function revokeConsent(userId: string) {
  await db.retargetingConsent.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await db.pushSubscription.updateMany({
    where: { userId, isActive: true },
    data: { isActive: false, lastError: "consent revoked", lastErrorAt: new Date() },
  });
  const existing = await db.notificationPreference.findUnique({ where: { userId } });
  if (existing) {
    await db.notificationPreference.update({
      where: { userId },
      data: { push: false, telegram: false, bale: false },
    });
  }
}

/** True when Web Push may be delivered to this user/anonymous visitor right now. */
export async function canNotifyPush(target: {
  userId?: string | null;
  anonymousId?: string | null;
}): Promise<boolean> {
  const settings = await getRetargetingSettings();
  if (!settings.pushEnabled || !settings.activePushProvider) return false;
  if (target.userId) {
    const consent = await db.retargetingConsent.findFirst({
      where: { userId: target.userId, revokedAt: null }, orderBy: { grantedAt: "desc" },
    });
    const prefs = await db.notificationPreference.findUnique({ where: { userId: target.userId } });
    return !!(consent?.baseConsent && prefs?.push);
  }
  if (target.anonymousId) {
    if (!settings.anonymousPush) return false;
    const consent = await db.retargetingConsent.findFirst({
      where: { anonymousId: target.anonymousId, userId: null, revokedAt: null },
      orderBy: { grantedAt: "desc" },
    });
    return !!consent?.baseConsent;
  }
  return false;
}

/** True when a messenger channel may message this user (independent opt-ins). */
export async function canNotifyMessenger(userId: string, provider: "TELEGRAM" | "BALE"): Promise<boolean> {
  const settings = await getRetargetingSettings();
  if (provider === "TELEGRAM" && !settings.telegramEnabled) return false;
  if (provider === "BALE" && !settings.baleEnabled) return false;
  const consent = await db.retargetingConsent.findFirst({
    where: { userId, revokedAt: null }, orderBy: { grantedAt: "desc" },
  });
  const prefs = await db.notificationPreference.findUnique({ where: { userId } });
  return !!(consent?.baseConsent && prefs && (provider === "TELEGRAM" ? prefs.telegram : prefs.bale));
}

/** Quiet-hours check (Tehran local hour vs preference window). */
export async function withinQuietHours(userId: string, now: Date = new Date()): Promise<boolean> {
  const prefs = await db.notificationPreference.findUnique({ where: { userId } });
  if (!prefs || prefs.quietStart == null || prefs.quietEnd == null) return false;
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran", hour: "2-digit", hour12: false,
  }).format(now));
  return prefs.quietStart <= prefs.quietEnd
    ? hour >= prefs.quietStart && hour < prefs.quietEnd
    : hour >= prefs.quietStart || hour < prefs.quietEnd;
}

/** Effective deep link for a preference-scoped notification target. */
export function preferenceSafeUrl(raw: string | null | undefined): string {
  return sanitizeNotificationUrl(raw, process.env.NEXT_PUBLIC_SITE_URL);
}
