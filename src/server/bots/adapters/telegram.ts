import { adapterBase, BaseAdapter, BotApiError } from "./base";
import type { WebhookInfo } from "../types";

/**
 * Telegram Bot API adapter — https://api.telegram.org/bot<token>/<method>.
 * Webhook authenticity is verified server-side via the official
 * `secret_token` mechanism: setWebhook stores a secret that Telegram then
 * echoes back in the `X-Telegram-Bot-Api-Secret-Token` header on every update.
 */
export class TelegramAdapter extends BaseAdapter {
  readonly provider = "TELEGRAM" as const;
  protected readonly base = adapterBase("TELEGRAM");

  async setWebhook(token: string, url: string, secret: string): Promise<{ ok: true }> {
    await this.raw("setWebhook", token, {
      url,
      secret_token: secret,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: false,
    });
    return { ok: true };
  }

  async getWebhookInfo(token: string): Promise<WebhookInfo> {
    return this.raw<WebhookInfo>("getWebhookInfo", token);
  }

  async deleteWebhook(token: string): Promise<{ ok: true }> {
    await this.raw("deleteWebhook", token, { drop_pending_updates: false });
    return { ok: true };
  }

  deepLink(username: string, startCode?: string): string {
    const u = username.replace(/^@/, "");
    return startCode ? `https://t.me/${u}?start=${encodeURIComponent(startCode)}` : `https://t.me/${u}`;
  }

  private async raw<T = unknown>(
    method: string,
    token: string,
    body?: Record<string, unknown>
  ): Promise<T> {
    const res = await fetch(`${this.base}/bot${encodeURIComponent(token)}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(15000),
    }).catch((e) => {
      throw new BotApiError(`خطای شبکه در ارتباط با تلگرام: ${e?.message ?? e}`, true);
    });
    const json = (await res.json().catch(() => null)) as
      | { ok: boolean; result?: T; description?: string }
      | null;
    if (!json || !json.ok) {
      const status = res.status;
      throw new BotApiError(
        `تلگرام «${method}» را رد کرد: ${json?.description ?? `HTTP ${status}`}`,
        status === 429 || status >= 500
      );
    }
    return json.result as T;
  }
}
