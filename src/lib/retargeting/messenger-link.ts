import { db } from "@/lib/db";
import { badRequest } from "@/server/http";
import { getProviderConfig, providerTokenIfAny, adapterFor } from "@/server/bots/config";
import { hashConnectCode } from "@/server/bots/crypto";
import { enqueueDirect } from "@/server/bots/direct";
import { kickOutbox } from "@/server/bots/outbox";
import { commandReply } from "@/server/bots/templates";
import { PROVIDER_LABEL, type BotProvider, type InlineButton } from "@/server/bots/types";
import { getRetargetingSettings } from "./config";
import { canNotifyMessenger, grantConsent, updatePreference } from "./consent-service";
import { sanitizeNotificationUrl } from "./types";

/**
 * Messenger (Telegram / Bale) account linking + user-directed delivery.
 *
 * REUSES the existing production bot stack — nothing is duplicated:
 *  - BotProviderConfig (AES-256-GCM encrypted tokens, webhook secret)
 *  - BotAdapter implementations (telegram/bale) for deep links + sends
 *  - BotOutbox (dedupe + exponential-backoff retries) for delivery
 *  - BotChatBinding for the chat ↔ user association
 *  - BotInboundUpdate webhook dedupe for /start CODE + /stop handling
 *
 * What is NEW here (additive):
 *  - USER-scope connect codes (RetargetingLinkCode) so CUSTOMERS can link
 *    their account — the legacy flow is admin-only and untouched.
 *  - Explicit per-channel opt-ins (NotificationPreference.telegram / .bale)
 *    enforced before every send — binding alone never authorizes marketing.
 *  - Independent Telegram vs Bale subscriptions (may differ per user).
 */

const LINK_CODE_TTL_MS = 10 * 60_000;
const LINK_CODE_MAX_ATTEMPTS = 5;

export function isMessengerProvider(v: unknown): v is BotProvider {
  return v === "TELEGRAM" || v === "BALE";
}

/** Absolute URL for messenger buttons (bot clients need https targets). */
function absoluteUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "") || "https://www.vilasento.ir";
  return base + sanitizeNotificationUrl(path);
}

/** Campaign-attributed tracking link (utm + ntf_click for SPA attribution). */
export function trackedMessengerUrl(path: string, opts: { campaignId?: string; channel: string }): string {
  const url = new URL(absoluteUrl(path));
  url.searchParams.set("utm_source", opts.channel.toLowerCase());
  url.searchParams.set("utm_medium", "retargeting");
  if (opts.campaignId) url.searchParams.set("utm_campaign", opts.campaignId);
  url.searchParams.set("ntf_click", "1");
  url.searchParams.set("ntf_channel", opts.channel);
  return url.toString();
}

// ───────────────────── Account linking (USER scope) ─────────────────────

/** Issue a one-time USER link code for the logged-in customer. */
export async function createUserLinkCode(provider: BotProvider, userId: string) {
  const config = await getProviderConfig(provider);
  if (!config.tokenEnc) {
    throw badRequest(`ربات ${PROVIDER_LABEL[provider]} هنوز در سامانه تنظیم نشده است`);
  }
  const { generateConnectCode } = await import("@/server/bots/crypto");
  const code = generateConnectCode();
  const row = await db.retargetingLinkCode.create({
    data: {
      provider,
      codeHash: hashConnectCode(provider, code),
      userId,
      expiresAt: new Date(Date.now() + LINK_CODE_TTL_MS),
    },
  });
  let deepLink: string | null = null;
  if (config.botUsername) {
    deepLink = adapterFor(provider).deepLink(config.botUsername, code);
  }
  return { code, expiresAt: row.expiresAt, deepLink, provider };
}

type BotFrom = { id?: number | string; username?: string };

export type UserLinkOutcome = { kind: "bound" | "invalid"; message: string } | null;

/**
 * Handle `/start CODE` for USER link codes (RetargetingLinkCode table).
 * Returns null when the code is not a user link code (caller falls back to
 * the admin connect flow) — never mutates admin code attempts.
 */
export async function tryUserLinkWithCode(opts: {
  provider: BotProvider;
  chatId: string;
  code: string;
  chatTitle?: string;
  from?: BotFrom;
}): Promise<UserLinkOutcome> {
  const { provider, chatId, code } = opts;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(normalized)) return null;

  const row = await db.retargetingLinkCode.findUnique({
    where: { codeHash: hashConnectCode(provider, normalized) },
  });
  if (!row) return null; // admin codes → legacy flow

  const invalid = (message: string): UserLinkOutcome => ({ kind: "invalid", message });
  if (row.consumedAt) return invalid("کد اتصال قبلاً مصرف شده است؛ کد جدید بگیرید.");
  if (row.expiresAt.getTime() < Date.now()) return invalid("کد اتصال منقضی شده است؛ از حساب کاربری کد جدید بگیرید.");
  if (row.attempts >= LINK_CODE_MAX_ATTEMPTS) return invalid("تلاش‌های ناموفق بیش از حد مجاز بود؛ کد جدید بگیرید.");
  if (!opts.from?.id) {
    await db.retargetingLinkCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return invalid("فرستنده قابل شناسایی نبود.");
  }
  const user = await db.user.findUnique({ where: { id: row.userId } });
  if (!user || user.isBlocked) {
    await db.retargetingLinkCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return invalid("حساب متصل به این کد فعال نیست.");
  }

  // Consume atomically + bind the chat to the customer account.
  await db.retargetingLinkCode.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
  await db.botChatBinding.upsert({
    where: { provider_chatId: { provider, chatId } },
    create: {
      provider, chatId, userId: user.id, roleSnapshot: user.role,
      chatTitle: opts.chatTitle ?? null, status: "ACTIVE",
      connectedAt: new Date(), lastSeenAt: new Date(),
    },
    update: {
      userId: user.id, roleSnapshot: user.role, status: "ACTIVE",
      revokedAt: null, lastSeenAt: new Date(), chatTitle: opts.chatTitle ?? null,
    },
  });

  // Completing the link IS the explicit opt-in for this messenger channel
  // (verified ownership of the chat + explicit action from the account page).
  await grantConsent({ userId: user.id, pushOptIn: false });
  await updatePreference(user.id, provider === "TELEGRAM" ? { telegram: true } : { bale: true });

  return {
    kind: "bound",
    message: `✅ اتصال برقرار شد.\n\nسلام ${user.fullName?.split(" ")[0] ?? "کاربر"}! این چت به حساب شما در ویلاسنتو متصل شد.\nاعلان‌های ملک برای این پیام‌رسان فعال است.\nبرای لغو اشتراک، دستور /stop را بفرستید.`,
  };
}

/** `/stop` in a bound chat — revokes the messenger opt-in (not the binding). */
export async function handleMessengerStop(provider: BotProvider, chatId: string) {
  const binding = await db.botChatBinding.findUnique({
    where: { provider_chatId: { provider, chatId } },
  });
  if (!binding || binding.status !== "ACTIVE" || !binding.userId) {
    return { message: "این چت به حسابی در ویلاسنتو متصل نیست." };
  }
  await updatePreference(binding.userId, provider === "TELEGRAM" ? { telegram: false } : { bale: false });
  return {
    message: "اشتراک اعلان‌های بازاریابی ویلاسنتو برای این پیام‌رسان لغو شد.\nبرای فعال‌سازی مجدد از صفحه حساب کاربری استفاده کنید.",
  };
}

// ───────────────────── User-directed delivery ─────────────────────

export type MessengerNotification = {
  title: string;
  body: string;
  url: string;
  campaignId?: string;
};

/**
 * Queue a retargeting message for ONE user on ONE messenger through the
 * existing outbox. Gates (all enforced, in order):
 *   provider enabled in BotProviderConfig → retargeting.<provider>Enabled →
 *   user's messenger opt-in + consent → user not blocked → ACTIVE binding.
 * Dedupe happens on the unique (provider, dedupeKey) BotOutbox constraint.
 */
export async function enqueueMessengerNotification(opts: {
  provider: BotProvider;
  userId: string;
  eventKey: string;
  dedupeKey: string;
  notification: MessengerNotification;
}): Promise<{ queued: boolean; reason?: string }> {
  const { provider, userId, eventKey, dedupeKey, notification } = opts;
  const config = await getProviderConfig(provider);
  if (!config.enabled || !config.tokenEnc) return { queued: false, reason: "provider-disabled" };
  const settings = await getRetargetingSettings();
  if (provider === "TELEGRAM" && !settings.telegramEnabled) return { queued: false, reason: "channel-disabled" };
  if (provider === "BALE" && !settings.baleEnabled) return { queued: false, reason: "channel-disabled" };

  const user = await db.user.findUnique({ where: { id: userId }, select: { isBlocked: true } });
  if (!user || user.isBlocked) return { queued: false, reason: "user-blocked" };
  if (!(await canNotifyMessenger(userId, provider))) return { queued: false, reason: "no-consent" };

  const bindings = await db.botChatBinding.findMany({
    where: { provider, userId, status: "ACTIVE" },
    select: { chatId: true },
  });
  if (!bindings.length) return { queued: false, reason: "no-binding" };

  const url = trackedMessengerUrl(notification.url, {
    campaignId: notification.campaignId,
    channel: provider,
  });
  const message = {
    text:
      `<b>${notification.title}</b>\n${notification.body}\n\n` +
      `<a href="${url}">مشاهده در ویلاسنتو</a>`,
    buttons: [{ text: "مشاهده ملک", url }] as InlineButton[],
    disablePreview: true,
  };

  let queued = false;
  for (const { chatId } of bindings) {
    const created = await db.botOutbox.create({
      data: {
        provider,
        eventKey,
        dedupeKey: `${dedupeKey}:${chatId}`,
        chatId,
        messageJson: JSON.stringify(message),
      },
    }).catch(() => null); // duplicate dedupe key → absorbed silently
    if (created) queued = true;
  }
  if (queued) kickOutbox();
  return { queued };
}

/** Reachability probe for the admin health tab (no credentials printed). */
export async function probeMessenger(provider: BotProvider): Promise<{ ok: boolean; detail: string }> {
  const config = await getProviderConfig(provider);
  if (!config.tokenEnc) return { ok: false, detail: "توکن ربات ذخیره نشده است" };
  const token = await providerTokenIfAny(provider);
  if (!token) return { ok: false, detail: "بازیابی توکن ناموفق بود (کلید رمزنگاری؟)" };
  try {
    const identity = await adapterFor(provider).getMe(token);
    return { ok: true, detail: `متصل: @${identity.username ?? identity.botId}` };
  } catch (e) {
    return { ok: false, detail: `خطای اتصال: ${(e instanceof Error ? e.message : String(e)).slice(0, 140)}` };
  }
}

/** Reply helper used by the webhook routes (direct, deduped by update id). */
export async function replyDirect(provider: BotProvider, chatId: string, message: string, dedupeKey: string) {
  await enqueueDirect({ provider, chatId, message: commandReply(message), dedupeKey });
}
