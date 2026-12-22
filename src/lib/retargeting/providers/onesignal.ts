import { onesignalConfigured } from "../config";
import type { PushNotificationPayload } from "../types";
import type { DeliveryOutcome } from "../types";

/**
 * OneSignal provider — the CONDITIONAL fallback Web Push provider.
 *
 * Free-plan reality check (verified 2026-12 against onesignal.com, see
 * docs/retargeting/onesignal.md):
 *  - Web push on the Free plan is capped at ~10,000 subscribers per send.
 *  - Mobile push is moving to a 1,000 MAU cap (from Oct 2026) — irrelevant
 *    for this web-only integration, but never activate paid features.
 *  - Advanced segmentation/analytics features are paid; this adapter uses
 *    only the free create-notification API with explicit player ids.
 *  - Nothing in this file activates paid tiers; if a call fails with a
 *    paid-feature error it is reported, never retried blindly.
 *
 * The REST API key (ONESIGNAL_REST_API_KEY) is server-only. The app id is a
 * public identifier and may live in NEXT_PUBLIC_ONESIGNAL_APP_ID.
 */

const API_BASE = "https://onesignal.com/api/v1";

/** Free-plan documentation constants surfaced in the admin panel. */
export const ONESIGNAL_FREE_PLAN_NOTES = {
  webPushSubscribersPerSend: 10_000,
  mobileMauCap: 1_000,
  paidFeaturesToAvoid: ["advanced segmentation", "A/B testing", "journeys", "premium analytics"],
} as const;

/** Create one notification addressed to explicit player ids (free-plan safe). */
export async function sendOneSignal(
  playerIds: string[],
  payload: PushNotificationPayload,
  url?: string
): Promise<DeliveryOutcome> {
  if (!onesignalConfigured()) {
    return { ok: false, error: "OneSignal تنظیم نشده است (NEXT_PUBLIC_ONESIGNAL_APP_ID / ONESIGNAL_REST_API_KEY)", retryable: false };
  }
  const appId = process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID!.trim();
  const apiKey = process.env.ONESIGNAL_REST_API_KEY!.trim();
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
  try {
    const res = await fetch(`${API_BASE}/notifications`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${apiKey}`,
      },
      body: JSON.stringify({
        app_id: appId,
        include_player_ids: playerIds.slice(0, 2000), // free-plan batch safety
        headings: { en: payload.title, fa: payload.title },
        contents: { en: payload.body, fa: payload.body },
        url: /^https?:\/\//.test(payload.url) ? payload.url : siteUrl + payload.url,
        data: {
          eventKey: payload.eventKey,
          ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
          notificationChannel: "ONESIGNAL",
        },
        // Never ask for paid capabilities.
        isChromeWeb: true,
        isFirefox: true,
        isSafari: false, // Safari web push needs the paid Safari APNs cert
        isIos: false,
        isAndroid: false,
        isAnyWeb: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as {
      id?: string; errors?: string | string[];
    } | null;
    if (!res.ok || (json && json.errors)) {
      const errors = json?.errors
        ? Array.isArray(json.errors) ? json.errors.join("; ") : json.errors
        : `HTTP ${res.status}`;
      const retryable = res.status === 429 || res.status >= 500;
      return { ok: false, error: errors.slice(0, 300), retryable };
    }
    return { ok: true, providerMessageId: json?.id ?? null };
  } catch (e) {
    return { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 300), retryable: true };
  }
}

export const oneSignalProvider = {
  id: "onesignal" as const,
  label: "OneSignal",
  isConfigured: onesignalConfigured,
  send: sendOneSignal,
  async probe(): Promise<{ ok: boolean; detail: string }> {
    if (!onesignalConfigured()) {
      return { ok: false, detail: "متغیرهای ONESIGNAL_* تنظیم نشده‌اند" };
    }
    try {
      const res = await fetch(`${API_BASE}/apps`, {
        method: "GET",
        headers: { Authorization: `Basic ${process.env.ONESIGNAL_REST_API_KEY!.trim()}` },
        signal: AbortSignal.timeout(8000),
      });
      return { ok: res.status === 200 || res.status === 401 ? res.status === 200 : res.status < 500, detail: `onesignal.com → HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, detail: `عدم دسترسی به OneSignal: ${e instanceof Error ? e.message : e}` };
    }
  },
};
