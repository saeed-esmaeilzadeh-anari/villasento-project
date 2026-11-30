import { adapterBase, BaseAdapter, BotApiError } from "./base";
import type { WebhookInfo } from "../types";

/**
 * Bale (بله) Bot API adapter — https://tapi.bale.ai/bot<token>/<method>.
 *
 * Bale mirrors the Telegram Bot API, but with real differences handled here:
 *  - setWebhook has NO `secret_token` parameter → authenticity relies on the
 *    random secret path segment of the webhook URL (constant-time checked)
 *    plus strict chat-binding validation on every update.
 *  - Webhook targets must be HTTPS on port 443 or 88.
 *  - Deep links use ble.ir/<username>?start=<code>.
 *  - sendMessage may not honor parse_mode on some server versions; the shared
 *    BaseAdapter automatically retries with plain text when parse errors occur.
 */
export class BaleAdapter extends BaseAdapter {
  readonly provider = "BALE" as const;
  protected readonly base = adapterBase("BALE");

  async setWebhook(token: string, url: string, _secret: string): Promise<{ ok: true }> {
    // `secret` is intentionally unused: Bale has no secret_token parameter.
    await this.raw("setWebhook", token, {
      url,
      allowed_updates: ["message", "callback_query"],
    });
    return { ok: true };
  }

  async getWebhookInfo(token: string): Promise<WebhookInfo> {
    return this.raw<WebhookInfo>("getWebhookInfo", token);
  }

  async deleteWebhook(token: string): Promise<{ ok: true }> {
    await this.raw("deleteWebhook", token);
    return { ok: true };
  }

  deepLink(username: string, startCode?: string): string {
    const u = username.replace(/^@/, "");
    return startCode ? `https://ble.ir/${u}?start=${encodeURIComponent(startCode)}` : `https://ble.ir/${u}`;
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
      throw new BotApiError(`خطای شبکه در ارتباط با بله: ${e?.message ?? e}`, true);
    });
    const json = (await res.json().catch(() => null)) as
      | { ok: boolean; result?: T; description?: string }
      | null;
    if (!json || !json.ok) {
      const status = res.status;
      throw new BotApiError(
        `بله «${method}» را رد کرد: ${json?.description ?? `HTTP ${status}`}`,
        status === 429 || status >= 500
      );
    }
    return json.result as T;
  }
}
