/**
 * Shared types + the notification event catalog for the messenger bots.
 * Providers: Bale (بله) and Telegram — both exposed through one common
 * adapter interface; behavior differences are handled inside the adapters.
 */

export type BotProvider = "BALE" | "TELEGRAM";

export const BOT_PROVIDERS: BotProvider[] = ["BALE", "TELEGRAM"];

export const PROVIDER_LABEL: Record<BotProvider, string> = {
  BALE: "بله",
  TELEGRAM: "تلگرام",
};

export function isBotProvider(v: unknown): v is BotProvider {
  return v === "BALE" || v === "TELEGRAM";
}

// ───────────────────────── Event catalog ─────────────────────────
// Every site event that can be pushed to bots. `defaultEnabled` is used
// when no explicit preference row exists (provider, eventKey).

export type EventCategory = "users" | "listings" | "requests" | "support" | "finance" | "security";

export type EventDef = {
  key: string;
  label: string; // Persian label for the admin panel
  category: EventCategory;
  defaultEnabled: boolean;
};

export const EVENT_CATEGORY_LABEL: Record<EventCategory, string> = {
  users: "کاربران",
  listings: "املاک",
  requests: "درخواست‌های مشتریان",
  support: "پشتیبانی آنلاین",
  finance: "پرداخت و امور مالی",
  security: "امنیت و سلامت سایت",
};

export const EVENT_CATALOG: EventDef[] = [
  // ── کاربران ──
  { key: "USER_REGISTERED", label: "ثبت‌نام کاربر جدید", category: "users", defaultEnabled: true },
  { key: "AGENT_REGISTERED", label: "ثبت‌نام مشاور املاک", category: "users", defaultEnabled: true },
  { key: "OWNER_REGISTERED", label: "ثبت‌نام مالک", category: "users", defaultEnabled: true },
  { key: "USER_PROFILE_UPDATED", label: "تغییر اطلاعات مهم حساب", category: "users", defaultEnabled: false },
  { key: "USER_RECOVERY_REQUEST", label: "درخواست بازیابی حساب", category: "users", defaultEnabled: false },

  // ── املاک ──
  { key: "LISTING_CREATED", label: "ثبت ملک جدید (ویلا/باغ‌ویلا/زمین)", category: "listings", defaultEnabled: true },
  { key: "LISTING_SUBMITTED", label: "ارسال ملک برای تأیید مدیریت", category: "listings", defaultEnabled: true },
  { key: "LISTING_APPROVED", label: "تأیید ملک", category: "listings", defaultEnabled: true },
  { key: "LISTING_REJECTED", label: "رد ملک", category: "listings", defaultEnabled: true },
  { key: "LISTING_PUBLISHED", label: "انتشار ملک", category: "listings", defaultEnabled: true },
  { key: "LISTING_DISABLED", label: "غیرفعال شدن ملک", category: "listings", defaultEnabled: false },
  { key: "LISTING_ARCHIVED", label: "آرشیو شدن ملک", category: "listings", defaultEnabled: false },
  { key: "LISTING_EDITED", label: "ویرایش ملک", category: "listings", defaultEnabled: false },
  { key: "LISTING_REPORTED", label: "گزارش تخلف درباره ملک", category: "listings", defaultEnabled: true },
  { key: "LISTING_VERIFICATION_REQUESTED", label: "درخواست اعتبارسنجی جدید", category: "listings", defaultEnabled: false },
  { key: "LISTING_VERIFICATION_VERIFIED", label: "تأیید شدن اعتبارسنجی ملک", category: "listings", defaultEnabled: true },
  { key: "LISTING_VERIFICATION_REJECTED", label: "رد شدن اعتبارسنجی ملک", category: "listings", defaultEnabled: false },

  // ── درخواست‌های مشتریان ──
  { key: "CONTACT_REQUEST", label: "درخواست تماس / پیام از فرم تماس", category: "requests", defaultEnabled: true },
  { key: "VISIT_REQUESTED", label: "درخواست بازدید از ملک", category: "requests", defaultEnabled: true },
  { key: "PROPERTY_REPORT_LEAD", label: "سرنخ جدید درباره ملک", category: "requests", defaultEnabled: false },
  { key: "PROPERTY_REQUEST_CREATED", label: "درخواست جدید بازار معکوس", category: "requests", defaultEnabled: true },


  // ── پشتیبانی آنلاین ──
  { key: "SUPPORT_CONVERSATION_CREATED", label: "ایجاد گفتگوی پشتیبانی جدید", category: "support", defaultEnabled: true },
  { key: "SUPPORT_NEW_CUSTOMER_MESSAGE", label: "پیام جدید مشتری در گفتگو", category: "support", defaultEnabled: true },
  { key: "SUPPORT_AGENT_REPLIED", label: "پاسخ کارشناس به مشتری", category: "support", defaultEnabled: false },
  { key: "SUPPORT_ASSIGNED", label: "ارجاع گفتگو به اپراتور", category: "support", defaultEnabled: true },
  { key: "SUPPORT_CLOSED", label: "بسته شدن گفتگو", category: "support", defaultEnabled: false },
  { key: "SUPPORT_UNANSWERED_WARNING", label: "هشدار گفتگوی بی‌پاسخ", category: "support", defaultEnabled: true },

  // ── پرداخت و امور مالی ──
  { key: "PAYMENT_SUCCEEDED", label: "پرداخت موفق", category: "finance", defaultEnabled: true },
  { key: "PAYMENT_FAILED", label: "پرداخت ناموفق", category: "finance", defaultEnabled: true },
  { key: "REFUND_CREATED", label: "بازگشت وجه", category: "finance", defaultEnabled: true },

  // ── امنیت و سلامت سایت ──
  { key: "SECURITY_LOGIN_SUSPICIOUS", label: "هشدار تلاش‌های مشکوک ورود", category: "security", defaultEnabled: true },
  { key: "SYSTEM_ERROR", label: "خطای مهم سرور / API", category: "security", defaultEnabled: true },
  { key: "UPLOAD_ERROR", label: "خطای مهم آپلود فایل", category: "security", defaultEnabled: true },
];

export const EVENT_KEYS = new Set(EVENT_CATALOG.map((e) => e.key));

export function eventDef(key: string): EventDef | undefined {
  return EVENT_CATALOG.find((e) => e.key === key);
}

// ───────────────────── Outbound message shape ─────────────────────
// `text` is HTML (a small, safe subset: <b>, <i>, <code>, <a>).
// Adapters adapt it per provider (Bale falls back to plain text if the
// API rejects parse_mode).

export type InlineButton = { text: string; url?: string; callbackData?: string };

export type BotMessage = {
  text: string;
  buttons?: InlineButton[];
  /** Removes link previews for compact notifications. */
  disablePreview?: boolean;
};

export type OutboundPayload = BotMessage & { chatId: string };

export type AdapterSendResult = { ok: true; messageId: string } | { ok: false; error: string; retryable: boolean };

/** Interface implemented by every provider adapter. */
export interface BotAdapter {
  readonly provider: BotProvider;
  getMe(token: string): Promise<BotIdentity>;
  send(token: string, payload: OutboundPayload): Promise<AdapterSendResult>;
  setWebhook(token: string, url: string, secret: string): Promise<{ ok: true }>;
  getWebhookInfo(token: string): Promise<WebhookInfo>;
  deleteWebhook(token: string): Promise<{ ok: true }>;
  answerCallback(token: string, callbackQueryId: string, text?: string, alert?: boolean): Promise<void>;
  /** Deep link to open a private chat with the bot (?start=<code>). */
  deepLink(username: string, startCode?: string): string;
}

export type BotIdentity = {
  botId: string;
  username: string | null;
  name: string | null;
};

export type WebhookInfo = {
  pendingUpdateCount?: number;
  lastErrorMessage?: string | null;
  lastErrorDate?: number | null;
  url?: string | null;
};
