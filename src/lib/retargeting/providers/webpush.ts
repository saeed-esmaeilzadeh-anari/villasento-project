import { webpushConfigured, getWebpushPublicKey } from "../config";
import type { PushNotificationPayload } from "../types";
import type { DeliveryOutcome } from "../types";

/**
 * Native Web Push provider (VAPID, RFC 8291/8292) — the ZERO-COST default.
 * No external account, no vendor lock-in: keys are generated locally with
 * `npx web-push generate-vapid-keys` and provided through env vars.
 *
 *  - WEBPUSH_VAPID_PUBLIC_KEY / WEBPUSH_VAPID_PRIVATE_KEY: server env
 *  - WEBPUSH_VAPID_SUBJECT: mailto: contact for push services
 * The private key NEVER leaves the server.
 */

const TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days — push services may queue

/** Classify delivery errors per RFC 8188/8030 semantics. */
function classifyError(status: number, message: string, retryable: boolean): DeliveryOutcome {
  if (status === 404 || status === 410) {
    // Subscription expired or gone — target is dead, deactivate it upstream.
    return { ok: false, error: `subscription gone (HTTP ${status})`, retryable: false, invalidTarget: true };
  }
  if (status === 429) {
    return { ok: false, error: `rate limited by push service (HTTP 429)`, retryable: true };
  }
  if (status >= 500) {
    return { ok: false, error: `push service error (HTTP ${status})`, retryable: true };
  }
  return { ok: false, error: message.slice(0, 300), retryable: false };
}

/** Send a notification to one VAPID subscription (endpoint + keys). */
export async function sendWebPush(
  subscription: { endpoint: string; p256dh?: string | null; auth?: string | null },
  payload: PushNotificationPayload
): Promise<DeliveryOutcome> {
  if (!webpushConfigured()) {
    return { ok: false, error: "کلیدهای VAPID تنظیم نشده‌اند (WEBPUSH_VAPID_* env)", retryable: false };
  }
  if (!subscription.p256dh || !subscription.auth) {
    return { ok: false, error: "کلیدهای اشتراک ناقص است", retryable: false, invalidTarget: true };
  }
  try {
    const { sendNotification, setVapidDetails } = await import("web-push");
    const subject = process.env.WEBPUSH_VAPID_SUBJECT?.trim() || "mailto:support@vilasento.ir";
    setVapidDetails(subject, process.env.WEBPUSH_VAPID_PUBLIC_KEY!.trim(), process.env.WEBPUSH_VAPID_PRIVATE_KEY!.trim());
    const result = await sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      JSON.stringify(payload),
      { TTL: TTL_SECONDS }
    );
    return { ok: true, providerMessageId: result.headers?.location ?? null };
  } catch (e) {
    const statusCode = (e as { statusCode?: number }).statusCode;
    const message = e instanceof Error ? e.message : String(e);
    return classifyError(statusCode ?? 0, message, false);
  }
}

export const webPushProvider = {
  id: "webpush" as const,
  label: "وب‌پوش بومی (VAPID)",
  isConfigured: webpushConfigured,
  publicKey: getWebpushPublicKey,
  send: sendWebPush,
  /** Self-hosted: connectivity always equals the site's own availability. */
  async probe(): Promise<{ ok: boolean; detail: string }> {
    if (!webpushConfigured()) return { ok: false, detail: "کلیدهای VAPID تنظیم نشده‌اند" };
    return { ok: true, detail: "آماده ارسال (بدون سرویس خارجی)" };
  },
};
