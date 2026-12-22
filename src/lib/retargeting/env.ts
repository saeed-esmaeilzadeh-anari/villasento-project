/**
 * Smart Retargeting env-capability checks — PURE (no imports at all).
 *
 * These helpers answer "is provider X usable on this deployment?" from env
 * vars only. They never return secret VALUES — only booleans and the
 * public-by-design identifiers (VAPID public key, Firebase web config,
 * OneSignal app id).
 */

// ─────────────── presence checks (no secret values leak) ───────────────

export function webpushConfigured(): boolean {
  return !!process.env.WEBPUSH_VAPID_PUBLIC_KEY?.trim()
    && !!process.env.WEBPUSH_VAPID_PRIVATE_KEY?.trim();
}

/** Server-side Admin SDK credentials (service account JSON, base64 or raw). */
export function fcmServerConfigured(): boolean {
  return !!process.env.FIREBASE_SERVICE_ACCOUNT_B64?.trim();
}

/** Client web config (public identifiers, safe for the browser bundle). */
export function fcmClientConfigured(): boolean {
  return !!process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim()
    && !!process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim()
    && !!process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim();
}

export function fcmConfigured(): boolean {
  return fcmServerConfigured() && fcmClientConfigured();
}

export function onesignalConfigured(): boolean {
  return !!process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID?.trim()
    && !!process.env.ONESIGNAL_REST_API_KEY?.trim();
}

export function getWebpushPublicKey(): string | null {
  const key = process.env.WEBPUSH_VAPID_PUBLIC_KEY?.trim();
  return key || null;
}

/** Deployment-level default for the active Web Push provider. */
export function envDefaultProvider(): "webpush" | "fcm" | "onesignal" | "disabled" {
  const raw = (process.env.RETARGETING_PUSH_PROVIDER ?? "").trim().toLowerCase();
  return raw === "fcm" || raw === "onesignal" || raw === "disabled" ? raw : "webpush";
}

/**
 * Public (safe-to-expose) web config for the client stack. Used by
 * /api/retargeting/config — private keys are NEVER included.
 */
export function publicClientConfig() {
  return {
    webpush: { vapidPublicKey: getWebpushPublicKey() },
    fcm: fcmClientConfigured()
      ? {
          apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
          authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
          projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
          messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
          appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
          vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "",
        }
      : null,
    onesignal: {
      appId: process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID?.trim() || null,
    },
    ga4MeasurementId: process.env.GOOGLE_ANALYTICS_ID?.trim() || null,
    envDefaultProvider: envDefaultProvider(),
  };
}
