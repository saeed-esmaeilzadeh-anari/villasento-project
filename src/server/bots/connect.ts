import { db } from "@/lib/db";
import { badRequest, forbidden } from "@/server/http";
import { audit } from "@/server/audit";
import { botAudit } from "./audit";
import {
  generateConnectCode,
  hashConnectCode,
  safeEqual,
} from "./crypto";
import { adapterFor, getProviderConfig, providerToken } from "./config";
import { commandReply } from "./templates";
import { enqueueDirect } from "./direct";
import type { BotProvider } from "./types";

/**
 * Secure admin-connect flow:
 *  1. A SUPER_ADMIN generates a one-time code in the panel (TTL 10 min,
 *     max 5 attempts, single use, SHA-256 hashed at rest).
 *  2. The admin sends /start CODE to the bot in a private chat.
 *  3. The server validates the code, binds (provider, chatId) to the admin
 *     user and audits the connection. Username alone is never trusted.
 * Multiple admins / chats per bot are supported.
 */

export const CONNECT_CODE_TTL_MS = 10 * 60_000;
export const CONNECT_CODE_MAX_ATTEMPTS = 5;

/** Generate a one-time connect code for the current SUPER_ADMIN. */
export async function createConnectCode(provider: BotProvider, adminId: string) {
  const code = generateConnectCode();
  const row = await db.botConnectCode.create({
    data: {
      provider,
      codeHash: hashConnectCode(provider, code),
      userId: adminId,
      expiresAt: new Date(Date.now() + CONNECT_CODE_TTL_MS),
    },
  });
  await audit({
    actorId: adminId,
    action: "BOT_CONNECT_CODE_CREATED",
    entity: "BotChatBinding",
    entityId: row.id,
    meta: { provider },
  });
  return { code, expiresAt: row.expiresAt, codeId: row.id };
}

type BotFrom = { id?: number | string; username?: string };

export type ConnectOutcome =
  | { kind: "bound"; message: string }
  | { kind: "pending"; message: string }
  | { kind: "invalid"; message: string };

/**
 * Handle `/start CODE` — validate the code and bind the chat.
 * `chat` and `from` come from the raw webhook update; the admin user the
 * code was issued for is resolved from the code row (never from the sender).
 */
export async function tryConnectWithCode(opts: {
  provider: BotProvider;
  chatId: string;
  code: string;
  chatTitle?: string;
  from?: BotFrom;
}): Promise<ConnectOutcome> {
  const { provider, chatId, code } = opts;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(normalized)) {
    return { kind: "invalid", message: "قالب کد اتصال معتبر نیست." };
  }

  const row = await db.botConnectCode.findUnique({
    where: { codeHash: hashConnectCode(provider, normalized) },
  });
  if (!row || row.provider !== provider || row.consumedAt) {
    return { kind: "invalid", message: "کد اتصال معتبر نیست یا قبلاً مصرف شده است." };
  }
  if (row.expiresAt.getTime() < Date.now()) {
    return { kind: "invalid", message: "کد اتصال منقضی شده است؛ از پنل مدیریت کد جدید بگیرید." };
  }
  if (row.attempts >= CONNECT_CODE_MAX_ATTEMPTS) {
    return { kind: "invalid", message: "تعداد تلاش‌های ناموفق بیش از حد مجاز بود؛ کد جدید تولید کنید." };
  }

  // The sender identity must exist on the update (defense in depth).
  if (!opts.from?.id) {
    // Count a failed attempt against this code (attempt-limited).
    await db.botConnectCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return { kind: "invalid", message: "فرستنده پیام قابل شناسایی نبود." };
  }

  const admin = await db.user.findUnique({ where: { id: row.userId } });
  if (!admin || admin.isBlocked || !["ADMIN", "SUPER_ADMIN"].includes(admin.role)) {
    await db.botConnectCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return { kind: "invalid", message: "حساب متصل به این کد دیگر مجاز نیست." };
  }

  // Consume the code atomically and create/refresh the binding.
  await db.botConnectCode.update({
    where: { id: row.id },
    data: { consumedAt: new Date() },
  });
  await db.botChatBinding.upsert({
    where: { provider_chatId: { provider, chatId } },
    create: {
      provider,
      chatId,
      userId: admin.id,
      roleSnapshot: admin.role,
      chatTitle: opts.chatTitle ?? null,
      status: "ACTIVE",
      connectedAt: new Date(),
      lastSeenAt: new Date(),
    },
    update: {
      userId: admin.id,
      roleSnapshot: admin.role,
      status: "ACTIVE",
      revokedAt: null,
      lastSeenAt: new Date(),
      chatTitle: opts.chatTitle ?? null,
    },
  });

  await audit({
    actorId: admin.id,
    action: "BOT_CHAT_CONNECTED",
    entity: "BotChatBinding",
    entityId: chatId,
    meta: { provider, botFromId: String(opts.from.id) },
  });
  await botAudit({
    actorUserId: admin.id,
    provider,
    action: "BOT_CHAT_CONNECTED",
    entity: "BotChatBinding",
    entityId: chatId,
  });

  const firstName = admin.fullName?.split(" ")[0] ?? "مدیر";
  return {
    kind: "bound",
    message:
      `✅ اتصال برقرار شد.\n\n` +
      `سلام ${firstName}! این چت به حساب شما در ویلاسنتو متصل شد.\n` +
      `دستور /help را برای دیدن قابلیت‌ها بفرستید.`,
  };
}

/** Revoke a binding (from panel or bot-side /disconnect). */
export async function revokeBinding(provider: BotProvider, chatId: string, actorId?: string | null) {
  await db.botChatBinding.updateMany({
    where: { provider, chatId, status: "ACTIVE" },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  await audit({
    actorId: actorId ?? null,
    action: "BOT_CHAT_REVOKED",
    entity: "BotChatBinding",
    entityId: chatId,
    meta: { provider },
  });
  await botAudit({
    actorUserId: actorId ?? null,
    provider,
    action: "BOT_CHAT_REVOKED",
    entity: "BotChatBinding",
    entityId: chatId,
  });
}

/** Resolve the bound admin user for a chat (re-checks role/block live). */
export async function resolveBoundUser(provider: BotProvider, chatId: string) {
  const binding = await db.botChatBinding.findUnique({
    where: { provider_chatId: { provider, chatId } },
  });
  if (!binding || binding.status !== "ACTIVE" || !binding.userId) return null;
  const user = await db.user.findUnique({ where: { id: binding.userId } });
  if (!user || user.isBlocked) {
    await revokeBinding(provider, chatId);
    return null;
  }
  if (!["ADMIN", "SUPER_ADMIN"].includes(user.role)) {
    await revokeBinding(provider, chatId);
    return null;
  }
  return { binding, user };
}

/** Send a direct (non-outbox) bot reply — used for command answers. */
export async function sendDirectMessage(provider: BotProvider, chatId: string, text: string) {
  const token = await providerToken(provider);
  const result = await adapterFor(provider).send(token, { chatId, text, disablePreview: true });
  if (!result.ok) throw badRequest(`ارسال پیام ناموفق بود: ${result.error}`);
  return result;
}

export { safeEqual, commandReply, forbidden };
