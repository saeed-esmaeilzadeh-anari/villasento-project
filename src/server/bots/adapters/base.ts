import type {
  AdapterSendResult,
  BotAdapter,
  BotIdentity,
  BotMessage,
  OutboundPayload,
  WebhookInfo,
} from "../types";

/**
 * Shared plumbing for provider adapters: a small HTTP client with timeout
 * and normalized error handling. Both Bale and Telegram expose a
 * "bot<token>/<method>" JSON API; only base URLs and a few quirks differ.
 *
 * Base URL overrides (useful for self-hosted proxies and integration tests):
 *   BOT_API_BASE_TELEGRAM  (default https://api.telegram.org)
 *   BOT_API_BASE_BALE      (default https://tapi.bale.ai)
 */

export const DEFAULT_BASES = {
  TELEGRAM: "https://api.telegram.org",
  BALE: "https://tapi.bale.ai",
} as const;

export function adapterBase(provider: "TELEGRAM" | "BALE"): string {
  const envKey = provider === "TELEGRAM" ? "BOT_API_BASE_TELEGRAM" : "BOT_API_BASE_BALE";
  const raw = process.env[envKey]?.trim();
  return raw ? raw.replace(/\/+$/, "") : DEFAULT_BASES[provider];
}

export class BotApiError extends Error {
  retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

const REQUEST_TIMEOUT_MS = Number(process.env.BOT_API_TIMEOUT_MS ?? 15000);

async function callApi<T>(
  base: string,
  token: string,
  method: string,
  body?: Record<string, unknown>
): Promise<T> {
  const url = `${base}/bot${encodeURIComponent(token)}/${method}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new BotApiError(`خطای شبکه در ارتباط با سرویس پیام‌رسان: ${msg}`, true);
  }

  let json: { ok?: boolean; result?: T; description?: string; error_code?: number };
  try {
    json = (await res.json()) as typeof json;
  } catch {
    throw new BotApiError(`پاسخ نامعتبر از سرویس پیام‌رسان (HTTP ${res.status})`, res.status >= 500);
  }

  if (!res.ok || !json.ok) {
    const description = json.description || `HTTP ${res.status}`;
    // 4xx (except 429) are permanent mistakes (bad token, bad payload…).
    const retryable = res.status === 429 || res.status >= 500;
    throw new BotApiError(`API ${method} ناموفق بود: ${description}`, retryable);
  }
  return json.result as T;
}

/** Shared implementation used by both concrete adapters. */
export abstract class BaseAdapter implements BotAdapter {
  abstract readonly provider: "TELEGRAM" | "BALE";
  protected abstract readonly base: string;

  async getMe(token: string): Promise<BotIdentity> {
    type Res = { id: number; username?: string; first_name?: string; last_name?: string };
    const r = await callApi<Res>(this.base, token, "getMe");
    return {
      botId: String(r.id),
      username: r.username ?? null,
      name: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
    };
  }

  async send(token: string, payload: OutboundPayload): Promise<AdapterSendResult> {
    type Res = { message_id: number };
    const body: Record<string, unknown> = {
      chat_id: payload.chatId,
      text: payload.text,
      disable_web_page_preview: payload.disablePreview !== false,
      link_preview_options: { is_disabled: true },
    };
    if (payload.buttons?.length) {
      body.reply_markup = {
        inline_keyboard: payload.buttons.map((b) => [
          b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.callbackData ?? "noop" },
        ]),
      };
    }

    // First try HTML formatting (bold/links). If the provider rejects the
    // parse mode, transparently retry once with plain text.
    for (const parseMode of ["HTML", null]) {
      const attempt = { ...body };
      if (parseMode) attempt.parse_mode = parseMode;
      else attempt.text = stripHtml(String(attempt.text));
      try {
        const r = await callApi<Res>(this.base, token, "sendMessage", attempt);
        return { ok: true, messageId: String(r.message_id) };
      } catch (e) {
        if (parseMode && isParseModeError(e)) continue; // fall back to plain text
        const err = e instanceof BotApiError ? e : new BotApiError(String(e));
        return { ok: false, error: err.message, retryable: err.retryable };
      }
    }
    return { ok: false, error: "ارسال پیام ناموفق بود", retryable: true };
  }

  async answerCallback(token: string, callbackQueryId: string, text?: string, alert = false): Promise<void> {
    try {
      await callApi(this.base, token, "answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        text: text ?? undefined,
        show_alert: alert || undefined,
      });
    } catch {
      /* answering callbacks is best-effort; never block processing */
    }
  }

  abstract setWebhook(token: string, url: string, secret: string): Promise<{ ok: true }>;
  abstract getWebhookInfo(token: string): Promise<WebhookInfo>;
  abstract deleteWebhook(token: string): Promise<{ ok: true }>;
  abstract deepLink(username: string, startCode?: string): string;
}

/** Removes a small HTML subset for plain-text sending. */
export function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(b|strong|i|em|code|pre|a|u)[^>]*>/gi, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"');
}

function isParseModeError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /parse|entities|can't parse|باد|Bad Request/i.test(msg);
}

export type { BotMessage, WebhookInfo };
