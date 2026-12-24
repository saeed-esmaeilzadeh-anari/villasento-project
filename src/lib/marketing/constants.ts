/**
 * Smart Lead Generation, CRM & Marketing Automation — shared contracts.
 *
 * Dependency-free (pure) module so both server services and client views —
 * and the node test-suite — can import it safely.
 *
 * HARD CONTRACTS (never regress):
 *  1. A contact without valid documented consent NEVER enters an outbound
 *     marketing queue. A phone number published in an advertisement is NOT
 *     consent (ماده ۷۶ قانون تجارت الکترونیکی + اسپم ممنوع).
 *  2. Suppression (unsubscribe/block) is enforced at queue-build time AND
 *     re-checked immediately before every single send.
 *  3. One outbound message per (campaign, lead) — ever. UNIQUE dedupeKey.
 *  4. No phone-number harvesting from third-party platforms; the Divar
 *     opportunity monitor stores URLs/metadata for human review only.
 */

// ── Lead statuses (full lifecycle) ──
export const LEAD_STATUSES = [
  "NEW",
  "PENDING_REVIEW",
  "CONSENT_REQUIRED",
  "QUALIFIED",
  "CONTACT_APPROVED",
  "MESSAGE_QUEUED",
  "MESSAGE_SENT",
  "RESPONDED",
  "CONVERTED",
  "UNSUBSCRIBED",
  "BLOCKED",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export function isLeadStatus(v: string): v is LeadStatus {
  return (LEAD_STATUSES as readonly string[]).includes(v);
}

// ── Acquisition sources (all consent-aware) ──
export const LEAD_SOURCES = [
  "WEBSITE_FORM",
  "OWNER_REGISTRATION",
  "SUBSCRIPTION_FORM",
  "MANUAL",
  "CSV_IMPORT",
  "API_INTEGRATION",
  "OPPORTUNITY_REVIEW",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export function isLeadSource(v: string): v is LeadSource {
  return (LEAD_SOURCES as readonly string[]).includes(v);
}

/** Persian labels for the admin UI. */
export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  WEBSITE_FORM: "فرم وب‌سایت",
  OWNER_REGISTRATION: "ثبت‌نام مالک",
  SUBSCRIPTION_FORM: "فرم اشتراک بازاریابی",
  MANUAL: "ثبت دستی مدیر",
  CSV_IMPORT: "ورودی CSV",
  API_INTEGRATION: "یکپارچگی مجاز",
  OPPORTUNITY_REVIEW: "بررسی فرصت",
};

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  NEW: "جدید",
  PENDING_REVIEW: "در انتظار بررسی",
  CONSENT_REQUIRED: "نیازمند رضایت",
  QUALIFIED: "واجد شرایط",
  CONTACT_APPROVED: "تماس تأیید شده",
  MESSAGE_QUEUED: "پیام در صف",
  MESSAGE_SENT: "پیام ارسال شده",
  RESPONDED: "پاسخ داده",
  CONVERTED: "تبدیل به آگهی",
  UNSUBSCRIBED: "لغو اشتراک",
  BLOCKED: "مسدود",
};

// ── Messaging channels & providers ──
export const MESSAGE_CHANNELS = ["SMS", "TELEGRAM", "BALE", "WHATSAPP"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];
export function isMessageChannel(v: string): v is MessageChannel {
  return (MESSAGE_CHANNELS as readonly string[]).includes(v);
}

export const OUTBOUND_STATUSES = [
  "QUEUED", "SENDING", "SENT", "FAILED", "SKIPPED", "CANCELLED",
] as const;

export const CAMPAIGN_STATUSES = [
  "DRAFT", "SCHEDULED", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED", "FAILED",
] as const;

// ── Template placeholders whitelist ──
export const TEMPLATE_PLACEHOLDERS = [
  "firstName",
  "city",
  "propertyType",
  "websiteUrl",
] as const;
export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number];
export function isTemplatePlaceholder(v: string): v is TemplatePlaceholder {
  return (TEMPLATE_PLACEHOLDERS as readonly string[]).includes(v);
}

/** Extracts {{placeholder}} tokens. */
export function extractPlaceholders(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g)) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

// ── Consent policy ──
export const CONSENT_POLICY_VERSION = "2026-12-24";

/** Public consent text shown on the opt-in form and stored as evidence. */
export const CONSENT_POLICY_TEXT =
  "با تأیید این گزینه موافقت می‌کنید که ویلاسنتو پیام‌های بازاریابی مرتبط با ثبت رایگان آگهی ملک شما را ارسال کند. شما می‌توانید هر زمان از طریق لینک لغو اشتراک در پیام‌ها یا صفحه لغو اشتراک ویلاسنتو، دریافت پیام‌ها را متوقف کنید.";

// ── Divar opportunity monitor — research categories ──
export const MARKETING_OPPORTUNITY_CATEGORIES = [
  "اجاره باغ ویلا در مشهد",
  "اجاره روزانه باغ ویلا مشهد",
  "اجاره ویلای استخردار مشهد",
  "اجاره باغ در شاهنامه مشهد",
  "اجاره باغ ویلا در جاده سنتو",
  "اجاره ویلا در طرقبه و شاندیز",
] as const;

/** Keyword sets used to CLASSIFY a listing (never to harvest contacts). */
export const OPPORTUNITY_CLASSIFIERS: Record<string, string[]> = {
  "اجاره باغ ویلا در مشهد": ["باغ ویلا", "باغویلا", "مشهد"],
  "اجاره روزانه باغ ویلا مشهد": ["روزانه", "باغ ویلا", "باغویلا", "مشهد"],
  "اجاره ویلای استخردار مشهد": ["استخر", "استخردار", "ویلا", "مشهد"],
  "اجاره باغ در شاهنامه مشهد": ["شاهنامه", "باغ", "مشهد"],
  "اجاره باغ ویلا در جاده سنتو": ["سنتو", "باغ ویلا", "باغویلا"],
  "اجاره ویلا در طرقبه و شاندیز": ["طرقبه", "شاندیز", "ویلا"],
};

/**
 * Classifies free text into the best-matching research category.
 * Deterministic, dependency-free; returns null when nothing matches.
 */
export function classifyOpportunity(text: string): { category: string; matched: string[] } | null {
  const hay = text ?? "";
  let best: { category: string; score: number; matched: string[] } | null = null;
  for (const [category, keywords] of Object.entries(OPPORTUNITY_CLASSIFIERS)) {
    const matched = keywords.filter((k) => hay.includes(k));
    if (matched.length === 0) continue;
    const score = matched.length;
    if (!best || score > best.score) best = { category, score, matched };
  }
  if (!best) return null;
  return { category: best.category, matched: best.matched };
}

/** Fields permitted inside LeadOpportunity.metaJson (non-sensitive only). */
export const OPPORTUNITY_META_WHITELIST = [
  "areaName", "rooms", "priceText", "publishedAt", "listingKind", "note",
] as const;

/** Guards LeadOpportunity.metaJson: whitelist-only, strips anything that
 *  even looks like a phone number (defense in depth against harvesting). */
export function sanitizeOpportunityMeta(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!(OPPORTUNITY_META_WHITELIST as readonly string[]).includes(k)) continue;
    const s = String(v ?? "").slice(0, 200);
    if (!s) continue;
    if (/(?:\+98|0098|98|0)?9\d{9}/.test(s.replace(/[\s-]/g, ""))) continue; // phone-like → dropped
    out[k] = s;
  }
  return out;
}

/** Only official Divar origin listing URLs are accepted for opportunity entries. */
export function isDivarListingUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return false;
    if (!/(^|\.)divar\.ir$/.test(u.hostname)) return false;
    return /^\/v\//.test(u.pathname); // listing detail pages only
  } catch {
    return false;
  }
}

// ── Default marketing template (editable in admin) ──
export const DEFAULT_TEMPLATE_KEY = "owner-acquisition-default";

export const DEFAULT_TEMPLATE_BODY =
  "سلام، وقت بخیر 🌹\n\nدر ویلاسنتو می‌تونید آگهی ویلاهاتون رو کاملاً رایگان ثبت کنید. خوشحال می‌شم ویلاهاتون رو در سایت معرفی کنیم. 😊\n\n🌐 https://www.vilasento.ir";

export const DEFAULT_TEMPLATE_FOOTER =
  "\n\n—\nاگر تمایل به دریافت پیام‌های ویلاسنتو ندارید، لغو اشتراک: {{unsubscribeUrl}}";

export const DEFAULT_TEMPLATE_NAME = "دعوت به ثبت رایگان آگهی (پیش‌فرض)";

// ── Automation settings keys (stored in SystemSetting via server/settings) ──
export const MARKETING_SETTING_KEYS = {
  queueEnabled: "marketing.queue.enabled",
  ratePerMinute: "marketing.queue.ratePerMinute",
  maxAttempts: "marketing.queue.maxAttempts",
  quietStartHour: "marketing.queue.quietStartHour",
  quietEndHour: "marketing.queue.quietEndHour",
  frequencyCapPerDay: "marketing.queue.frequencyCapPerDay",
  realSendEnabled: "marketing.queue.realSendEnabled",
} as const;

export const MARKETING_SETTING_DEFAULTS = {
  queueEnabled: "true",
  ratePerMinute: "20",
  maxAttempts: "3",
  quietStartHour: "9",
  quietEndHour: "21",
  frequencyCapPerDay: "1",
  realSendEnabled: "false",
} as const;

/** Safe integer parse with bounds — settings values are attacker-influenced
 *  via the admin UI, so every read is clamped. */
export function clampInt(raw: string | null | undefined, def: number, min: number, max: number): number {
  const n = Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}
