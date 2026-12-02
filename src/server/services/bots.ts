import { db } from "@/lib/db";
import { audit } from "@/server/audit";
import { botAudit } from "@/server/bots/audit";
import { stripHtml } from "@/server/bots/adapters/base";
import { badRequest, forbidden } from "@/server/http";
import type { SafeUser } from "@/server/session";
import {
  adapterFor,
  getProviderConfig,
  markError,
  markOk,
  providerToken,
  publicBaseUrl,
  toConfigRow,
} from "@/server/bots/config";
import { createConnectCode } from "@/server/bots/connect";
import {
  encryptToken,
  maskToken,
  tokenEncryptionReady,
  hashConnectCode,
  generateWebhookSecret,
} from "@/server/bots/crypto";
import { enqueueNotification, kickOutbox } from "@/server/bots/outbox";
import { notifyEvent } from "@/server/bots/events";
import { commandReply } from "@/server/bots/templates";
import { EVENT_CATALOG, isBotProvider, PROVIDER_LABEL, type BotProvider } from "@/server/bots/types";

/**
 * Admin service for the «مرکز ارتباطات و اعلان‌ها» section.
 * Configuration is SUPER_ADMIN-only (read APIs also stay behind the gate);
 * the raw token never leaves the server — only a masked form is returned.
 */

function requireSuperAdmin(user: SafeUser) {
  if (user.role !== "SUPER_ADMIN") {
    throw forbidden("تنظیمات ربات‌ها فقط برای «مدیر ارشد» سامانه مجاز است");
  }
}

export type AdminBotsConfig = {
  encryptionReady: boolean;
  webhookBaseUrl: string;
  providers: Awaited<ReturnType<typeof providerStatus>>[];
  eventCatalog: typeof EVENT_CATALOG;
  categoryLabels: Record<string, string>;
  preferences: { provider: string; eventKey: string; enabled: boolean }[];
  bindings: {
    provider: string; chatId: string; userName: string | null; userPhone: string | null;
    role: string | null; connectedAt: Date | null; lastSeenAt: Date | null; status: string;
  }[];
};

async function providerStatus(provider: BotProvider) {
  const row = await getProviderConfig(provider);
  const base = await toConfigRow(row);
  const chats = await db.botChatBinding.count({ where: { provider, status: "ACTIVE" } });
  return {
    ...base,
    label: PROVIDER_LABEL[provider],
    activeChats: chats,
    /** Suggested webhook path (secret portion) for transparency; the full URL
     *  is assembled server-side only. */
    webhookHint: `/api/bots/webhook/${provider.toLowerCase()}/••••••••`,
  };
}

export async function getConfig(user: SafeUser): Promise<AdminBotsConfig> {
  requireSuperAdmin(user);
  const prefs = await db.botNotificationPreference.findMany();
  const bindings = await db.botChatBinding.findMany({
    orderBy: { connectedAt: "desc" },
    take: 100,
  });
  const users = await db.user.findMany({
    where: { id: { in: bindings.map((b) => b.userId).filter(Boolean) as string[] } },
    select: { id: true, fullName: true, phone: true, role: true },
  });
  const userById = new Map(users.map((u) => [u.id, u]));

  return {
    encryptionReady: tokenEncryptionReady(),
    webhookBaseUrl: publicBaseUrl(),
    providers: [
      await providerStatus("BALE"),
      await providerStatus("TELEGRAM"),
    ],
    eventCatalog: EVENT_CATALOG,
    categoryLabels: {},
    preferences: prefs.map((p) => ({
      provider: p.provider,
      eventKey: p.eventKey,
      enabled: p.enabled,
    })),
    bindings: bindings.map((b) => ({
      provider: b.provider,
      chatId: b.chatId,
      userName: b.userId ? userById.get(b.userId)?.fullName ?? null : null,
      userPhone: b.userId ? userById.get(b.userId)?.phone ?? null : null,
      role: b.roleSnapshot,
      connectedAt: b.connectedAt,
      lastSeenAt: b.lastSeenAt,
      status: b.status,
    })),
  };
}

/** Save (and optionally immediately verify) a bot token. */
export async function saveToken(user: SafeUser, provider: string, token: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const clean = token.trim();
  if (!/^\d{6,12}:[A-Za-z0-9_-]{20,}$/.test(clean)) {
    throw badRequest("قالب توکن معتبر نیست؛ توکن کامل را از BotFather/بله دریافت کنید");
  }
  if (!tokenEncryptionReady()) {
    throw badRequest(
      "کلید رمزنگاری توکن (BOT_TOKEN_ENCRYPTION_KEY) در محیط تنظیم نشده است؛ برای امنیت داده‌ها ذخیره‌سازی توکن غیرفعال است"
    );
  }
  const enc = encryptToken(clean);
  await db.botProviderConfig.upsert({
    where: { provider },
    create: { provider, tokenEnc: enc, tokenMask: maskToken(clean), enabled: true, webhookSecret: generateWebhookSecret() },
    update: { tokenEnc: enc, tokenMask: maskToken(clean), enabled: true, status: "UNCONFIGURED" },
  });
  await audit({
    actorId: user.id,
    action: "BOT_TOKEN_SAVED",
    entity: "BotProviderConfig",
    entityId: provider,
    meta: { masked: maskToken(clean) },
  });
  await botAudit({
    actorUserId: user.id, provider, action: "BOT_TOKEN_SAVED",
    entity: "BotProviderConfig", entityId: provider, meta: { masked: maskToken(clean) },
  });
  return { ok: true, tokenMask: maskToken(clean) };
}

/** Validate the token with getMe and store the bot identity. */
export async function verifyToken(user: SafeUser, provider: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const token = await providerToken(provider);
  try {
    const identity = await adapterFor(provider).getMe(token);
    await markOk(provider, {
      botId: identity.botId,
      botUsername: identity.username,
      botName: identity.name,
    });
    await audit({ actorId: user.id, action: "BOT_TOKEN_VERIFIED", entity: "BotProviderConfig", entityId: provider });
    return { ok: true, bot: identity };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await markError(provider, msg);
    throw badRequest(`اعتبارسنجی توکن ناموفق بود: ${msg}`);
  }
}

/** Enable/disable a provider without deleting its stored token. */
export async function setEnabled(user: SafeUser, provider: string, enabled: boolean) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const row = await getProviderConfig(provider);
  if (enabled && !row.tokenEnc) throw badRequest("ابتدا توکن ربات را ذخیره کنید");
  await db.botProviderConfig.update({ where: { provider }, data: { enabled } });
  await audit({ actorId: user.id, action: enabled ? "BOT_ENABLED" : "BOT_DISABLED", entity: "BotProviderConfig", entityId: provider });
  return { ok: true };
}

/** Issue a one-time connect code (deep link included when username known). */
export async function generateConnectCodeFor(user: SafeUser, provider: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const row = await getProviderConfig(provider);
  if (!row.tokenEnc) throw badRequest("ابتدا توکن ربات را ذخیره کنید");
  const { code, expiresAt } = await createConnectCode(provider, user.id);
  let deepLink: string | null = null;
  if (row.botUsername) {
    deepLink = adapterFor(provider).deepLink(row.botUsername, code);
  }
  return { ok: true, code, expiresAt, deepLink, botUsername: row.botUsername };
}

/** Register the webhook on the provider side (URL = site + secret path). */
export async function registerWebhook(user: SafeUser, provider: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  let row = await getProviderConfig(provider);
  if (!row.tokenEnc) throw badRequest("ابتدا توکن ربات را ذخیره کنید");
  // defense in depth: a legacy row without a secret gets one on first use
  if (!row.webhookSecret) {
    row = await db.botProviderConfig.update({
      where: { provider },
      data: { webhookSecret: generateWebhookSecret() },
    });
  }
  const base = publicBaseUrl();
  if (!base.startsWith("https://")) {
    throw badRequest("برای ثبت Webhook، آدرس سایت باید HTTPS باشد (BOT_WEBHOOK_BASE_URL یا NEXT_PUBLIC_SITE_URL)");
  }
  const url = `${base}/api/bots/webhook/${provider.toLowerCase()}/${row.webhookSecret}`;
  const token = await providerToken(provider);
  try {
    await adapterFor(provider).setWebhook(token, url, row.webhookSecret);
    await db.botProviderConfig.update({
      where: { provider },
      data: { webhookRegistered: true, webhookUrl: base.replace(/\/+$/, "") + "/api/bots/webhook/" + provider.toLowerCase() + "/••••" },
    });
    await audit({ actorId: user.id, action: "BOT_WEBHOOK_SET", entity: "BotProviderConfig", entityId: provider, meta: { baseUrl: base } });
    return { ok: true, message: "وبهوک با موفقیت ثبت شد" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await markError(provider, msg);
    throw badRequest(`ثبت وبهوک ناموفق بود: ${msg}`);
  }
}

/** Check the provider-side webhook status. */
export async function checkWebhook(user: SafeUser, provider: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const token = await providerToken(provider);
  try {
    const info = await adapterFor(provider).getWebhookInfo(token);
    await markOk(provider);
    return { ok: true, info };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await markError(provider, msg);
    throw badRequest(`دریافت وضعیت وبهوک ناموفق بود: ${msg}`);
  }
}

/** Remove the webhook registration (keeps polling off; reversible). */
export async function deleteWebhook(user: SafeUser, provider: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const token = await providerToken(provider);
  try {
    await adapterFor(provider).deleteWebhook(token);
    await db.botProviderConfig.update({
      where: { provider },
      data: { webhookRegistered: false, webhookUrl: null },
    });
    await audit({ actorId: user.id, action: "BOT_WEBHOOK_DELETED", entity: "BotProviderConfig", entityId: provider });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw badRequest(`حذف وبهوک ناموفق بود: ${msg}`);
  }
}

/** Rotate the webhook secret (invalidates the previous webhook URL). */
export async function rotateWebhookSecret(user: SafeUser, provider: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const secret = generateWebhookSecret();
  await db.botProviderConfig.update({
    where: { provider },
    data: { webhookSecret: secret, webhookRegistered: false, webhookUrl: null },
  });
  await audit({ actorId: user.id, action: "BOT_WEBHOOK_SECRET_ROTATED", entity: "BotProviderConfig", entityId: provider });
  return { ok: true, message: "رمز وبهوک جدید تولید شد؛ وبهوک را دوباره ثبت کنید" };
}

/** Send a test message to every connected admin chat. */
export async function sendTestMessage(user: SafeUser, provider: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const row = await getProviderConfig(provider);
  if (!row.tokenEnc) throw badRequest("ابتدا توکن ربات را ذخیره کنید");
  const chats = await db.botChatBinding.findMany({ where: { provider, status: "ACTIVE" } });
  if (!chats.length) {
    throw badRequest("هنوز هیچ چتی متصل نشده است؛ ابتدا «اتصال حساب مدیر» را انجام دهید");
  }
  const message = commandReply(
    `✅ پیام آزمایشی ویلاسنتو\n\nاتصال ${PROVIDER_LABEL[provider as BotProvider]} برقرار است.\nزمان: ${new Date().toLocaleString("fa-IR")}`
  );
  let sent = 0;
  for (const chat of chats) {
    await enqueueNotification({
      provider: provider as BotProvider,
      eventKey: "SYSTEM_TEST",
      dedupeKey: `test:${Date.now()}:${chat.chatId}`,
      message,
    });
    sent++;
  }
  kickOutbox();
  await audit({ actorId: user.id, action: "BOT_TEST_MESSAGE", entity: "BotProviderConfig", entityId: provider });
  return { ok: true, queued: sent };
}

/** Disconnect a chat binding. */
export async function unbindChat(user: SafeUser, provider: string, chatId: string) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  await db.botChatBinding.updateMany({
    where: { provider, chatId, status: "ACTIVE" },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  await audit({
    actorId: user.id,
    action: "BOT_CHAT_UNBOUND",
    entity: "BotChatBinding",
    entityId: chatId,
    meta: { provider },
  });
  return { ok: true };
}

/** Toggle a single (provider, event) notification preference. */
export async function setPreference(user: SafeUser, provider: string, eventKey: string, enabled: boolean) {
  requireSuperAdmin(user);
  if (!isBotProvider(provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  if (!EVENT_CATALOG.some((e) => e.key === eventKey)) throw badRequest("رویداد نامعتبر است");
  await db.botNotificationPreference.upsert({
    where: { provider_eventKey: { provider, eventKey } },
    create: { provider, eventKey, enabled },
    update: { enabled },
  });
  await audit({
    actorId: user.id,
    action: "BOT_PREF_UPDATED",
    entity: "BotNotificationPreference",
    entityId: `${provider}:${eventKey}`,
    meta: { enabled },
  });
  return { ok: true };
}

// ─────────────────── History views (tabs 4 & 5) ───────────────────

export async function listInbound(
  user: SafeUser,
  filters: { provider?: string; q?: string; kind?: string; from?: string; to?: string; page?: number }
) {
  requireSuperAdmin(user);
  const where: Record<string, unknown> = {};
  if (filters.provider && isBotProvider(filters.provider)) where.provider = filters.provider;
  if (filters.kind && filters.kind !== "ALL") where.kind = filters.kind;
  if (filters.q) {
    where.OR = [
      { text: { contains: filters.q } },
      { fromUsername: { contains: filters.q } },
      { chatId: { contains: filters.q } },
    ];
  }
  if (filters.from || filters.to) {
    where.createdAt = {
      ...(filters.from ? { gte: new Date(filters.from) } : {}),
      ...(filters.to ? { lte: new Date(filters.to + "T23:59:59.999Z") } : {}),
    };
  }
  const page = Math.max(1, Number(filters.page ?? 1));
  const [items, total] = await Promise.all([
    db.botInboundUpdate.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
      skip: (page - 1) * 50,
    }),
    db.botInboundUpdate.count({ where }),
  ]);
  return { items, total, page, pageSize: 50 };
}

export async function listOutbox(
  user: SafeUser,
  filters: { provider?: string; q?: string; status?: string; eventKey?: string; from?: string; to?: string; page?: number }
) {
  requireSuperAdmin(user);
  const where: Record<string, unknown> = {};
  if (filters.provider && isBotProvider(filters.provider)) where.provider = filters.provider;
  if (filters.status && filters.status !== "ALL") where.status = filters.status;
  if (filters.eventKey && filters.eventKey !== "ALL") where.eventKey = filters.eventKey;
  if (filters.q) {
    where.OR = [
      { chatId: { contains: filters.q } },
      { messageJson: { contains: filters.q } },
      { lastError: { contains: filters.q } },
    ];
  }
  if (filters.from || filters.to) {
    where.createdAt = {
      ...(filters.from ? { gte: new Date(filters.from) } : {}),
      ...(filters.to ? { lte: new Date(filters.to + "T23:59:59.999Z") } : {}),
    };
  }
  const page = Math.max(1, Number(filters.page ?? 1));
  const [items, total] = await Promise.all([
    db.botOutbox.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
      skip: (page - 1) * 50,
      select: {
        id: true, provider: true, eventKey: true, chatId: true, status: true,
        attempts: true, maxAttempts: true, nextAttemptAt: true, sentAt: true,
        lastError: true, createdAt: true, messageJson: true,
      },
    }),
    db.botOutbox.count({ where }),
  ]);
  return {
    items: items.map((i) => ({
      ...i,
      preview: (() => {
        try {
          const m = JSON.parse(i.messageJson) as { text?: string };
          return stripHtml(m.text ?? "").slice(0, 140);
        } catch {
          return "";
        }
      })(),
      messageJson: undefined,
    })),
    total,
    page,
    pageSize: 50,
  };
}

/** Retry a failed outbound message right away. */
export async function retryOutbox(user: SafeUser, id: string) {
  requireSuperAdmin(user);
  const row = await db.botOutbox.findUnique({ where: { id } });
  if (!row) throw badRequest("رکورد یافت نشد");
  if (row.status === "SENT") throw badRequest("این پیام قبلاً ارسال شده است");
  await db.botOutbox.update({
    where: { id },
    data: { status: "PENDING", nextAttemptAt: new Date(), lastError: null },
  });
  kickOutbox();
  return { ok: true };
}

/** Guard used by the webhook routes (keeps the secret out of admin APIs). */
export async function assertWebhookSecret(provider: BotProvider, secret: string) {
  const row = await getProviderConfig(provider);
  if (!row.webhookSecret) return false;
  const { safeEqual } = await import("@/server/bots/crypto");
  return safeEqual(row.webhookSecret, secret);
}

/** Test-only helper (used by integration tests with overridden base URL). */
export async function _debugConnectCodeHash(provider: BotProvider, code: string) {
  return hashConnectCode(provider, code);
}

/** Smoke helper for the panel: ping provider + count queues. */
export async function runHealthCheck(user: SafeUser) {
  requireSuperAdmin(user);
  const [pending, inbound, failed] = await Promise.all([
    db.botOutbox.count({ where: { status: { in: ["PENDING", "SENDING"] } } }),
    db.botInboundUpdate.count(),
    db.botOutbox.count({ where: { status: "FAILED" } }),
  ]);
  return { pending, inbound, failed };
}

/** Exposed for events wiring in other services. */
export { notifyEvent };
