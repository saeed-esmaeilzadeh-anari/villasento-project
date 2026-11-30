import { db } from "@/lib/db";
import { BaleAdapter } from "./adapters/bale";
import { TelegramAdapter } from "./adapters/telegram";
import type { BotAdapter, BotProvider } from "./types";
import { PROVIDER_LABEL } from "./types";

/** One adapter instance per provider (stateless — safe to reuse). */
const adapters: Record<BotProvider, BotAdapter> = {
  BALE: new BaleAdapter(),
  TELEGRAM: new TelegramAdapter(),
};

export function adapterFor(provider: BotProvider): BotAdapter {
  return adapters[provider];
}

/**
 * Provider config service. The raw token NEVER leaves this module unencrypted:
 * it is stored AES-256-GCM encrypted and only read server-side for API calls.
 */
export type ProviderConfigRow = {
  id: string;
  provider: BotProvider;
  enabled: boolean;
  configured: boolean;
  tokenMask: string | null;
  botId: string | null;
  botUsername: string | null;
  botName: string | null;
  webhookRegistered: boolean;
  webhookUrl: string | null;
  status: string;
  lastOkAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
};

export async function getProviderConfig(provider: BotProvider) {
  let row = await db.botProviderConfig.findUnique({ where: { provider } });
  if (!row) {
    // First touch: create the config shell with a fresh webhook secret.
    const { generateWebhookSecret } = await import("./crypto");
    row = await db.botProviderConfig.create({
      data: { provider, webhookSecret: generateWebhookSecret() },
    });
  }
  return row;
}

/** Decrypt the stored token; throws a clean Persian 400 when unavailable. */
export async function providerToken(provider: BotProvider): Promise<string> {
  const row = await getProviderConfig(provider);
  if (!row.tokenEnc) {
    const label = PROVIDER_LABEL[provider];
    const { badRequest } = await import("@/server/http");
    throw badRequest(`توکن ${label} ذخیره نشده است؛ ابتدا توکن را در پنل مدیریت وارد کنید`);
  }
  const { decryptToken } = await import("./crypto");
  return decryptToken(row.tokenEnc);
}

export async function providerTokenIfAny(provider: BotProvider): Promise<string | null> {
  const row = await getProviderConfig(provider);
  if (!row.tokenEnc) return null;
  try {
    const { decryptToken } = await import("./crypto");
    return decryptToken(row.tokenEnc);
  } catch {
    return null;
  }
}

export async function toConfigRow(row: Awaited<ReturnType<typeof getProviderConfig>>): Promise<ProviderConfigRow> {
  return {
    id: row.id,
    provider: row.provider as BotProvider,
    enabled: row.enabled,
    configured: !!row.tokenEnc,
    tokenMask: row.tokenMask ?? null,
    botId: row.botId,
    botUsername: row.botUsername,
    botName: row.botName,
    webhookRegistered: row.webhookRegistered,
    webhookUrl: row.webhookUrl,
    status: row.status,
    lastOkAt: row.lastOkAt,
    lastError: row.lastError,
    lastErrorAt: row.lastErrorAt,
  };
}

/** Mark a successful bot API round-trip. */
export async function markOk(provider: BotProvider, patch: Partial<{
  botId: string; botUsername: string | null; botName: string | null;
}> = {}) {
  await db.botProviderConfig.update({
    where: { provider },
    data: {
      status: "CONNECTED",
      lastOkAt: new Date(),
      lastError: null,
      ...patch,
    },
  });
}

/** Record a bot API failure (Persian message, truncated). */
export async function markError(provider: BotProvider, message: string) {
  await db.botProviderConfig.update({
    where: { provider },
    data: { status: "ERROR", lastError: message.slice(0, 500), lastErrorAt: new Date() },
  }).catch(() => {});
}

/** Public base URL for webhook targets (never localhost in production). */
export function publicBaseUrl(): string {
  const raw = process.env.BOT_WEBHOOK_BASE_URL?.trim() || process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw) return raw.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production") return "https://www.vilasento.ir";
  return "http://localhost:3000";
}
