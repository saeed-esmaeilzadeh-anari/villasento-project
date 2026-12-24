/**
 * Messaging provider layer — modular abstraction over real channels.
 *
 * Provider selection & honesty contract:
 *  - Providers are configured EXCLUSIVELY via server-side env vars.
 *    Credentials never appear in API responses (only configured/enabled
 *    booleans and masks).
 *  - If a provider is not configured, sends are recorded with
 *    provider=UNCONFIGURED and status=SKIPPED — the system NEVER pretends
 *    a message was sent.
 *  - `realSendEnabled=false` (default) forces demo mode: messages are
 *    rendered, logged and stored with provider=DEMO, status=SENT*only as an
 *    internal simulation*, providerStatus="DEMO_SIMULATION" — clearly
 *    separated from real delivery in every report.
 *
 * Channels:
 *  - SMS        → Kavenegar REST (env: MARKETING_SMS_PROVIDER=kavenegar,
 *                 KAVENEGAR_API_KEY, KAVENEGAR_SENDER) — official documented API.
 *  - TELEGRAM   → reuses the existing bot infrastructure
 *                 (src/server/bots/adapters/telegram.ts + BotProviderConfig).
 *                 A lead is reachable ONLY when its phone matches a bound
 *                 bot chat (BotChatBinding) — else SKIPPED/NO_CHAT_BINDING.
 *  - BALE       → same, via bale adapter.
 *  - WHATSAPP   → Meta WhatsApp Cloud API (env: WHATSAPP_CLOUD_TOKEN,
 *                 WHATSAPP_CLOUD_PHONE_ID) — official API, env-gated.
 */

import { db } from "@/lib/db";

export type SendResult = {
  ok: boolean;
  provider: string;
  providerMessageId?: string;
  providerStatus?: string;
  error?: string;
  retryable?: boolean;
};

export type ChannelHealth = {
  channel: string;
  provider: string;
  configured: boolean;
  realSendEnabled: boolean;
  label: string;
  hint: string;
};

// ── SMS providers ─────────────────────────────────────────────

async function sendKavenegar(recepient: string, message: string): Promise<SendResult> {
  const provider = process.env.MARKETING_SMS_PROVIDER?.trim().toLowerCase();
  const key = process.env.KAVENEGAR_API_KEY?.trim();
  const sender = process.env.KAVENEGAR_SENDER?.trim();
  if (provider !== "kavenegar" || !key || !sender) {
    return { ok: false, provider: "KAVENEGAR", error: "UNCONFIGURED" };
  }

  const local = recepient.startsWith("+98") ? "0" + recepient.slice(3) : recepient;
  const url = new URL(`https://api.kavenegar.com/v1/${encodeURIComponent(key)}/sms/send.json`);
  url.searchParams.set("receptor", local.replace("+98", "98").replace(/^\+/, ""));
  url.searchParams.set("message", message.slice(0, 600));
  url.searchParams.set("sender", sender);

  try {
    const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(15_000) });
    const json = (await res.json().catch(() => null)) as
      | { return?: { status?: number; message?: string }; entries?: Array<{ messageid?: number; status?: string }> }
      | null;
    if (!res.ok || !json?.return || (json.return.status !== 200)) {
      return {
        ok: false, provider: "KAVENEGAR",
        error: `HTTP ${res.status}: ${json?.return?.message ?? "unknown"}`,
        retryable: res.status >= 500,
      };
    }
    return {
      ok: true, provider: "KAVENEGAR",
      providerMessageId: json.entries?.[0]?.messageid != null ? String(json.entries[0].messageid) : undefined,
      providerStatus: json.entries?.[0]?.status ?? "QUEUED_AT_PROVIDER",
    };
  } catch (e) {
    return { ok: false, provider: "KAVENEGAR", error: e instanceof Error ? e.message : String(e), retryable: true };
  }
}

// ── WhatsApp Cloud API ────────────────────────────────────────

async function sendWhatsappCloud(phoneE164: string, message: string): Promise<SendResult> {
  const token = process.env.WHATSAPP_CLOUD_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_CLOUD_PHONE_ID?.trim();
  if (!token || !phoneId) return { ok: false, provider: "WHATSAPP_CLOUD", error: "UNCONFIGURED" };

  try {
    const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: phoneE164.replace("+", ""),
        type: "text",
        text: { body: message.slice(0, 1500) },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as
      | { messages?: Array<{ id: string }>; error?: { message?: string } } | null;
    if (!res.ok || !json?.messages?.[0]) {
      return {
        ok: false, provider: "WHATSAPP_CLOUD",
        error: json?.error?.message ?? `HTTP ${res.status}`,
        retryable: res.status >= 500,
      };
    }
    return { ok: true, provider: "WHATSAPP_CLOUD", providerMessageId: json.messages[0].id, providerStatus: "ACCEPTED" };
  } catch (e) {
    return { ok: false, provider: "WHATSAPP_CLOUD", error: e instanceof Error ? e.message : String(e), retryable: true };
  }
}

// ── Telegram / Bale via existing bot infrastructure ───────────

/**
 * Resolves a bot chat for the lead's phone using the EXISTING
 * BotChatBinding infrastructure (site users who connected the official
 * bots). External leads with no binding are unreachable — that is honest
 * behavior, not a failure of consent.
 */
async function sendViaBot(provider: "TELEGRAM" | "BALE", phoneE164: string, message: string): Promise<SendResult> {
  const { getProviderConfig, providerTokenIfAny } = await import("@/server/bots/config");
  const config = await getProviderConfig(provider);
  if (!config.enabled || !config.tokenEnc) return { ok: false, provider, error: "UNCONFIGURED" };

  const localPhone = phoneE164.replace("+98", "0");
  const owner = await db.user.findUnique({ where: { phone: localPhone }, select: { id: true } });
  if (!owner) return { ok: false, provider, error: "NO_CHAT_BINDING" };
  const binding = await db.botChatBinding.findFirst({
    where: { provider, status: "ACTIVE", userId: owner.id },
    select: { chatId: true },
  });
  if (!binding) return { ok: false, provider, error: "NO_CHAT_BINDING" };

  const token = await providerTokenIfAny(provider);
  if (!token) return { ok: false, provider, error: "UNCONFIGURED" };

  const { TelegramAdapter } = await import("@/server/bots/adapters/telegram");
  const { BaleAdapter } = await import("@/server/bots/adapters/bale");
  const adapter = provider === "TELEGRAM" ? new TelegramAdapter() : new BaleAdapter();

  try {
    const result = await adapter.send(token, { chatId: binding.chatId, text: message.slice(0, 3500) });
    if (!result.ok) {
      return { ok: false, provider, error: result.error, retryable: result.retryable };
    }
    return { ok: true, provider, providerMessageId: result.messageId, providerStatus: "SENT" };
  } catch (e) {
    const retryable = (e as { retryable?: boolean })?.retryable === true;
    return { ok: false, provider, error: e instanceof Error ? e.message : String(e), retryable };
  }
}

// ── Unified dispatch ──────────────────────────────────────────

export type DispatchInput = {
  channel: string;
  phoneE164: string;
  message: string;
  realSendEnabled: boolean;
};

/** Simulated demo send — sandbox/testing only; never touches real networks. */
async function sendDemo(input: DispatchInput): Promise<SendResult> {
  console.log(`[MARKETING:DEMO] ${input.channel} → ${input.phoneE164.replace(/^(\+98\d{4})\d{5}(\d{2})$/, "$1*****$2")}: ${input.message.slice(0, 60)}…`);
  return { ok: true, provider: "DEMO", providerStatus: "DEMO_SIMULATION" };
}

export async function dispatchMessage(input: DispatchInput): Promise<SendResult> {
  if (!input.realSendEnabled) return sendDemo(input);
  switch (input.channel) {
    case "SMS":
      return sendKavenegar(input.phoneE164, input.message);
    case "WHATSAPP":
      return sendWhatsappCloud(input.phoneE164, input.message);
    case "TELEGRAM":
      return sendViaBot("TELEGRAM", input.phoneE164, input.message);
    case "BALE":
      return sendViaBot("BALE", input.phoneE164, input.message);
    default:
      return { ok: false, provider: "UNCONFIGURED", error: "UNKNOWN_CHANNEL" };
  }
}

// ── Health reporting (no secrets) ─────────────────────────────

export async function providersHealth(realSendEnabled: boolean): Promise<ChannelHealth[]> {
  const smsProvider = process.env.MARKETING_SMS_PROVIDER?.trim().toLowerCase();
  const smsCfg = smsProvider === "kavenegar" &&
    !!process.env.KAVENEGAR_API_KEY?.trim() && !!process.env.KAVENEGAR_SENDER?.trim();
  const [tgCfg, baleCfg] = await Promise.all([
    db.botProviderConfig.findFirst({ where: { provider: "TELEGRAM", enabled: true }, select: { id: true } }),
    db.botProviderConfig.findFirst({ where: { provider: "BALE", enabled: true }, select: { id: true } }),
  ]);
  const wa = !!process.env.WHATSAPP_CLOUD_TOKEN?.trim() && !!process.env.WHATSAPP_CLOUD_PHONE_ID?.trim();

  return [
    { channel: "SMS", provider: smsCfg ? "KAVENEGAR" : "UNCONFIGURED", configured: smsCfg, realSendEnabled, label: "پیامک (کاوه‌نگار)", hint: smsCfg ? "آماده" : "برای فعال‌سازی، MARKETING_SMS_PROVIDER=kavenegar و هر دو متغیر KAVENEGAR_API_KEY و KAVENEGAR_SENDER لازم است" },
    { channel: "TELEGRAM", provider: tgCfg ? "TELEGRAM" : "UNCONFIGURED", configured: !!tgCfg, realSendEnabled, label: "تلگرام (ربات رسمی)", hint: tgCfg ? "ربات فعال" : "ربات تلگرام در مرکز ربات‌ها فعال نشده" },
    { channel: "BALE", provider: baleCfg ? "BALE" : "UNCONFIGURED", configured: !!baleCfg, realSendEnabled, label: "بله (ربات رسمی)", hint: baleCfg ? "ربات فعال" : "ربات بله در مرکز ربات‌ها فعال نشده" },
    { channel: "WHATSAPP", provider: wa ? "WHATSAPP_CLOUD" : "UNCONFIGURED", configured: wa, realSendEnabled, label: "واتساپ (Cloud API)", hint: wa ? "آماده" : "WHATSAPP_CLOUD_TOKEN / WHATSAPP_CLOUD_PHONE_ID تنظیم نشده" },
  ];
}
