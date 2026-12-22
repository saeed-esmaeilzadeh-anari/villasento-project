/**
 * VilaSento Smart Retargeting — shared contract types + pure helpers.
 *
 * This module is intentionally dependency-free (no Prisma, no env, no
 * server-only imports) so both the client bundle and the regression tests
 * can import it. Everything that touches the database lives in the
 * sibling service modules.
 */

// ───────────────────── Channels & providers ─────────────────────

/** Delivery channels supported by the unified notification service. */
export type RetargetingChannel = "PUSH" | "TELEGRAM" | "BALE" | "IN_APP";

/**
 * Web Push provider ids. Exactly one is active site-wide at any moment
 * (admin-selectable); the same browser must never be registered with two
 * providers simultaneously — enforced client- and server-side.
 */
export type PushProviderId = "webpush" | "fcm" | "onesignal" | "disabled";

export const PUSH_PROVIDERS: PushProviderId[] = ["webpush", "fcm", "onesignal", "disabled"];

export const PUSH_PROVIDER_LABEL: Record<PushProviderId, string> = {
  webpush: "وب‌پوش بومی (VAPID)",
  fcm: "Firebase Cloud Messaging",
  onesignal: "OneSignal",
  disabled: "غیرفعال",
};

/** Normalized provider send outcome — every adapter returns exactly this. */
export type DeliveryOutcome =
  | { ok: true; providerMessageId?: string | null }
  | { ok: false; error: string; retryable: boolean; invalidTarget?: boolean };

// ───────────────────── Event catalog (GA4 mirror) ─────────────────────

/**
 * The 14 approved retargeting events. Names match GA4 requirements
 * (lowercase snake_case, ≤ 40 chars) so the same event can be forwarded to
 * GA4 without renaming. GA4 stays an analytics mirror — the first-party
 * RetargetingEvent store is the operational source of truth.
 */
export const RETARGETING_EVENTS = [
  "view_listing",
  "search_performed",
  "favorite_added",
  "favorite_removed",
  "contact_clicked",
  "lead_submitted",
  "booking_started",
  "booking_completed",
  "listing_submission_started",
  "listing_submission_completed",
  "push_subscribed",
  "push_unsubscribed",
  "notification_clicked",
  "campaign_return_visit",
] as const;

export type RetargetingEventName = (typeof RETARGETING_EVENTS)[number];

export function isRetargetingEventName(v: unknown): v is RetargetingEventName {
  return typeof v === "string" && (RETARGETING_EVENTS as readonly string[]).includes(v);
}

/**
 * GA4 event parameters whitelist. ONLY these keys may ever be forwarded to
 * Google Analytics — see docs/retargeting/ga4.md for the full privacy contract.
 */
export const GA4_PARAM_WHITELIST = [
  "listing_id",
  "listing_type",
  "transaction_type",
  "region_id",
  "campaign_id",
  "notification_channel",
] as const;

export type Ga4EventParams = Partial<Record<(typeof GA4_PARAM_WHITELIST)[number], string>>;

// ───────────────────── PII guards ─────────────────────

/** Matches Iranian mobile numbers, international forms and e-mail addresses. */
const PII_PATTERNS: RegExp[] = [
  /09\d{9}/, // 09xxxxxxxxx
  /(?:\+98|0098|98)9\d{9}/, // international forms
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i, // e-mail
  /\b\d{10}\b/, // bare national-id style numbers
];

/** True when a string looks like it contains personal data (never stored/sent). */
export function looksLikePii(value: string): boolean {
  return PII_PATTERNS.some((p) => p.test(value));
}

/** Deep-scrub a params object: whitelist-ish keys, cap lengths, drop PII values. */
export function scrubEventProps(
  input: Record<string, unknown> | null | undefined,
  maxProps = 8
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object") return out;
  for (const [rawKey, rawValue] of Object.entries(input).slice(0, 24)) {
    const key = rawKey.replace(/[^\w]/g, "_").slice(0, 40);
    const value = typeof rawValue === "string" || typeof rawValue === "number"
      ? String(rawValue)
      : "";
    if (!key || !value) continue;
    if (looksLikePii(value)) continue; // hard drop — never stored, never sent
    out[key] = value.slice(0, 120);
    if (Object.keys(out).length >= maxProps) break;
  }
  return out;
}

/** GA4-safe param object: whitelist only, values trimmed + PII-guarded. */
export function toGa4Params(input: Record<string, unknown> | null | undefined): Ga4EventParams {
  const scrubbed = scrubEventProps(input, 10);
  const out: Record<string, string> = {};
  for (const key of GA4_PARAM_WHITELIST) {
    const value = scrubbed[key];
    if (value && !looksLikePii(value)) out[key] = value.slice(0, 100);
  }
  return out as Ga4EventParams;
}

// ───────────────────── URLs & templates ─────────────────────

/**
 * Validate a notification deep link. Only same-site paths (or absolute URLs
 * on the deployment origin) are allowed — prevents open-redirect abuse via
 * campaign templates.
 */
export function sanitizeNotificationUrl(raw: string | null | undefined, origin?: string): string {
  const value = (raw ?? "").trim();
  if (!value || /[\u0000-\u001f\\]/.test(value)) return "/";
  if (/^https?:\/\//i.test(value)) {
    // Absolute URLs are accepted ONLY when the deployment origin is provided
    // and matches — otherwise reject (unknown origin = unsafe).
    const base = (origin ?? "").replace(/\/+$/, "");
    if (!base) return "/";
    try {
      const url = new URL(value);
      if (url.origin !== base) return "/";
      const path = url.pathname.replace(/\/{2,}/g, "/") + (url.search || "");
      return path.startsWith("/") ? path : "/" + path;
    } catch {
      return "/";
    }
  }
  if (!value.startsWith("/") || value.startsWith("//")) return "/";
  return value.replace(/\/{2,}/g, "/");
}

/**
 * Interpolate template variables into a notification template.
 * Values are HTML-escaped for the messenger HTML subset (<b>, <a>) safety;
 * braces are the variable syntax: {name}, {title}, {region}, {price}, {url}.
 */
export function interpolateTemplate(template: string, vars: Record<string, string> = {}): string {
  const escapeHtml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = vars[key];
    return value == null ? match : escapeHtml(String(value).slice(0, 300));
  });
}

// ───────────────────── Dedupe & frequency windows ─────────────────────

/** Tehran calendar day key (YYYY-MM-DD) — same convention as the Growth engine. */
export function tehranDayKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

/**
 * Deterministic idempotency key. Two calls with the same inputs can never
 * deliver twice: RetargetingDelivery.dedupeKey is UNIQUE and duplicate
 * creates are absorbed as no-ops.
 *   eventKey — scenario id (e.g. price_drop)
 *   targetId — stable per-recipient id (userId or endpoint hash)
 *   window   — "once" (dedupe forever) | "daily" (once per Tehran day)
 */
export function buildDedupeKey(eventKey: string, targetId: string, window: "once" | "daily"): string {
  const safeEvent = eventKey.replace(/[^\w:-]/g, "_").slice(0, 60);
  const safeTarget = targetId.replace(/[^\w:-]/g, "_").slice(0, 80);
  return window === "daily"
    ? `${safeEvent}:${tehranDayKey()}:${safeTarget}`
    : `${safeEvent}:${safeTarget}`;
}

/** Mask a push endpoint or chat id for safe display in the admin panel. */
export function maskTarget(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = String(raw);
  if (value.length <= 10) return value.slice(0, 2) + "••••";
  return value.slice(0, 8) + "••••" + value.slice(-4);
}

// ───────────────────── Scenario catalog ─────────────────────

/**
 * Retargeting notification scenarios (business events that produce user
 * notifications). Every scenario maps to a RetargetingTemplate key.
 */
export const NOTIFICATION_SCENARIOS = [
  { key: "new_listing_in_region", label: "ملک جدید در منطقه منتخب", defaultChannels: ["PUSH", "TELEGRAM", "BALE", "IN_APP"] },
  { key: "price_drop", label: "کاهش قیمت ملک نشان‌شده", defaultChannels: ["PUSH", "TELEGRAM", "BALE", "IN_APP"] },
  { key: "saved_search_match", label: "ملک جدید مطابق جست‌وجوی ذخیره‌شده", defaultChannels: ["PUSH", "TELEGRAM", "BALE", "IN_APP"] },
  { key: "incomplete_submission", label: "تکمیل نشده ثبت ملک", defaultChannels: ["PUSH", "IN_APP"] },
  { key: "listing_update", label: "به‌روزرسانی ملک مرتبط", defaultChannels: ["PUSH", "IN_APP"] },
  { key: "recommendation", label: "پیشنهاد ملک مرتبط", defaultChannels: ["PUSH", "IN_APP"] },
  { key: "campaign_generic", label: "کمپین بازاریابی", defaultChannels: ["PUSH", "TELEGRAM", "BALE", "IN_APP"] },
] as const;

export type NotificationScenarioKey = (typeof NOTIFICATION_SCENARIOS)[number]["key"];

export function isNotificationScenarioKey(v: unknown): v is NotificationScenarioKey {
  return typeof v === "string" && NOTIFICATION_SCENARIOS.some((s) => s.key === v);
}

// ───────────────────── Push payload (SW contract) ─────────────────────

/**
 * The JSON payload every push provider must deliver to the service worker.
 * FCM/OneSignal messages are normalized to this shape by their adapters.
 */
export type PushNotificationPayload = {
  title: string;
  body: string;
  url: string; // sanitized same-site deep link
  eventKey: string; // scenario key (e.g. price_drop)
  campaignId?: string; // short public campaign id (GA4 attribution)
  notificationChannel?: string; // WEBPUSH | FCM | ONESIGNAL
};

/** Validate an incoming push payload from the SW side (defense in depth). */
export function parsePushPayload(raw: unknown): PushNotificationPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const title = typeof data.title === "string" ? data.title.slice(0, 120) : "";
  const body = typeof data.body === "string" ? data.body.slice(0, 300) : "";
  if (!title || !body) return null;
  return {
    title,
    body,
    url: sanitizeNotificationUrl(typeof data.url === "string" ? data.url : "/"),
    eventKey: typeof data.eventKey === "string" ? data.eventKey.slice(0, 60) : "campaign_generic",
    campaignId: typeof data.campaignId === "string" ? data.campaignId.slice(0, 40) : undefined,
    notificationChannel: typeof data.notificationChannel === "string" ? data.notificationChannel.slice(0, 20) : undefined,
  };
}
