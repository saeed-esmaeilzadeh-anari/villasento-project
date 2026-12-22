import { fcmConfigured } from "../config";
import type { PushNotificationPayload } from "../types";
import type { DeliveryOutcome } from "../types";

/**
 * Firebase Cloud Messaging provider — server side via the Firebase Admin SDK
 * (lazy dynamic import so the dependency only loads when actually configured).
 *
 * Credentials: FIREBASE_SERVICE_ACCOUNT_B64 holds the FULL service-account
 * JSON (base64 recommended — it contains newline-escaped private keys).
 * It is read from env ONLY: never committed, never stored in the database,
 * never sent to the browser. Client web config (public identifiers by
 * design) flows through NEXT_PUBLIC_FIREBASE_* vars.
 *
 * Zero-cost note: FCM itself is free of charge. Accessibility from Iranian
 * server networks must be verified per deployment — see
 * docs/retargeting/testing-from-iran.md (OAuth2 + FCM endpoints).
 */

type MessagingLike = {
  send: (message: {
    token: string;
    notification: { title: string; body: string };
    webpush?: { fcmOptions?: { link?: string }; data?: Record<string, string> };
  }) => Promise<string>;
};

let cachedApp: { app: unknown; messaging: MessagingLike } | null = null;

/** Parse the service account from env (base64 or raw JSON). */
function readServiceAccount(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_B64?.trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(json) as {
      project_id?: string; client_email?: string; private_key?: string;
    };
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null;
    return {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key.replace(/\\n/g, "\n"),
    };
  } catch {
    return null;
  }
}

async function getMessagingOrNull(): Promise<MessagingLike | null> {
  if (!fcmConfigured()) return null;
  if (cachedApp) return cachedApp.messaging;
  const account = readServiceAccount();
  if (!account) return null;
  try {
    const { getApps, initializeApp, cert } = await import("firebase-admin/app");
    const { getMessaging } = await import("firebase-admin/messaging");
    const app = getApps().find((a) => a.name === "vilasento-retargeting")
      ?? initializeApp(
        { credential: cert({ projectId: account.projectId, clientEmail: account.clientEmail, privateKey: account.privateKey }) },
        "vilasento-retargeting"
      );
    const messaging = getMessaging(app) as unknown as MessagingLike;
    cachedApp = { app, messaging };
    return messaging;
  } catch (e) {
    console.error("[FCM_INIT]", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Send one FCM message by registration token; payload normalized to the SW contract. */
export async function sendFcm(token: string, payload: PushNotificationPayload): Promise<DeliveryOutcome> {
  const messaging = await getMessagingOrNull();
  if (!messaging) {
    return { ok: false, error: "Firebase Admin SDK تنظیم نشده است (FIREBASE_SERVICE_ACCOUNT_B64)", retryable: false };
  }
  try {
    const messageId = await messaging.send({
      token,
      notification: { title: payload.title, body: payload.body },
      webpush: {
        fcmOptions: { link: payload.url },
        data: {
          eventKey: payload.eventKey,
          ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
          notificationChannel: "FCM",
          url: payload.url,
        },
      },
    });
    return { ok: true, providerMessageId: messageId };
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    const message = e instanceof Error ? e.message : String(e);
    if (code.includes("registration-token-not-registered")
      || code.includes("invalid-argument")
      || code.includes("unregistered")) {
      return { ok: false, error: message.slice(0, 300), retryable: false, invalidTarget: true };
    }
    if (code.includes("unavailable") || code.includes("internal") || code.includes("quota")) {
      return { ok: false, error: message.slice(0, 300), retryable: true };
    }
    return { ok: false, error: message.slice(0, 300), retryable: false };
  }
}

export const fcmProvider = {
  id: "fcm" as const,
  label: "Firebase Cloud Messaging",
  isConfigured: fcmConfigured,
  send: sendFcm,
  async probe(): Promise<{ ok: boolean; detail: string }> {
    if (!fcmConfigured()) {
      return { ok: false, detail: "متغیرهای FIREBASE_* تنظیم نشده‌اند" };
    }
    // OAuth2 token endpoint reachability — the real send path of the Admin SDK.
    try {
      const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "HEAD",
        signal: AbortSignal.timeout(6000),
      });
      return { ok: res.status < 500, detail: `oauth2.googleapis.com → HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, detail: `عدم دسترسی به سرور Google: ${e instanceof Error ? e.message : e}` };
    }
  },
};
