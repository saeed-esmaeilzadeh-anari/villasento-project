import { toJalaali } from "jalaali-js";
import { faNum } from "@/lib/fa";
import { siteUrl } from "@/lib/seoJson";
import type { BotMessage, InlineButton } from "./types";

/**
 * Persian message templates for every notification event.
 * Text is a small HTML subset (<b>, <i>, <code>, <a>); adapters downgrade to
 * plain text automatically when a provider rejects parse_mode.
 * All links use the production site URL (never localhost).
 */

const J_MONTHS = [
  "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
  "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
];

/** Persian Jalali date-time for messages: «۲۹ آذر ۱۴۰۵ ساعت ۱۰:۳۰» */
export function faDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const dt = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return "—";
  try {
    const j = toJalaali(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    return `${faNum(j.jd)} ${J_MONTHS[j.jm - 1]} ${faNum(j.jy)} ساعت ${faNum(hh)}:${faNum(mm)}`;
  } catch {
    return dt.toISOString();
  }
}

export function esc(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function shortMoney(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${faNum(Number((n / 1_000_000_000).toFixed(1)))} میلیارد تومان`;
  if (n >= 1_000_000) return `${faNum(Number((n / 1_000_000).toFixed(1)))} میلیون تومان`;
  return `${faNum(Math.round(n).toLocaleString("en-US"))} تومان`;
}

const PROPERTY_TYPE_FA: Record<string, string> = {
  VILLA: "ویلا", GARDEN_VILLA: "باغ‌ویلا", GARDEN: "باغ", LAND: "زمین",
  APARTMENT: "آپارتمان", STAY: "اقامتگاه", OTHER: "سایر",
};

const TRANSACTION_FA: Record<string, string> = {
  SALE: "فروش", RENT: "رهن و اجاره", RAHN: "رهن", RAHN_RENT: "رهن + اجاره", STAY: "اقامت روزانه",
};

export const PROPERTY_TYPE_LABELS = PROPERTY_TYPE_FA;
export const TRANSACTION_LABELS = TRANSACTION_FA;

function priceLine(p: {
  transactionType?: string; salePrice?: number | null; rahnAmount?: number | null; rentAmount?: number | null;
}): string {
  switch (p.transactionType) {
    case "SALE": return p.salePrice ? shortMoney(p.salePrice) : "توافقی";
    case "RAHN": return p.rahnAmount ? `رهن ${shortMoney(p.rahnAmount)}` : "توافقی";
    case "RAHN_RENT": return `رهن ${p.rahnAmount ? shortMoney(p.rahnAmount) : "—"} + اجاره ${p.rentAmount ? shortMoney(p.rentAmount) : "—"}`;
    case "STAY": return p.rentAmount ? `${shortMoney(p.rentAmount)} هر شب` : "اقامت روزانه";
    default: return p.rentAmount ? `${shortMoney(p.rentAmount)} در ماه` : "توافقی";
  }
}

/** Truncate long texts to stay under provider limits (~4096 chars). */
function clamp(text: string, max = 3800): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…`;
}

function btn(text: string, url: string): InlineButton {
  return { text, url };
}

export function listingLink(id: string): string {
  return siteUrl(`/#/property/${id}`);
}

export function adminPanelLink(): string {
  return siteUrl("/#/admin/comms");
}

export type EventPayload = Record<string, unknown>;

function str(p: EventPayload, k: string): string {
  return typeof p[k] === "string" ? (p[k] as string) : p[k] == null ? "" : String(p[k]);
}
function num(p: EventPayload, k: string): number | null {
  const v = p[k];
  return typeof v === "number" ? v : v == null ? null : Number(v);
}

type ListingCtx = {
  id?: string; title?: string; code?: string; type?: string; transactionType?: string;
  salePrice?: number | null; rahnAmount?: number | null; rentAmount?: number | null;
  hostName?: string; cityName?: string; by?: string;
};

function listingLine(p: ListingCtx): string {
  const kind = `${PROPERTY_TYPE_FA[p.type ?? ""] ?? "ملک"} • ${TRANSACTION_FA[p.transactionType ?? ""] ?? ""}`;
  return [
    `🏷 <b>${esc(p.title || "ملک بدون عنوان")}</b>`,
    kind,
    p.code ? `کد آگهی: <code>${esc(p.code)}</code>` : "",
    p.cityName ? `شهر: ${esc(p.cityName)}` : "",
    `قیمت: ${priceLine(p)}`,
    p.hostName ? `ثبت‌کننده: ${esc(p.hostName)}` : "",
  ].filter(Boolean).join("\n");
}

function listingButtons(p: ListingCtx): InlineButton[] {
  const b: InlineButton[] = [];
  if (p.id) {
    b.push(btn(" مشاهده ملک", listingLink(p.id)));
    b.push(btn(" پنل مدیریت", siteUrl("/#/admin/listings")));
  }
  return b;
}

// ───────────────────────── Templates ─────────────────────────
// Each template returns a BotMessage or null (when nothing should be sent).

export type TemplateCtx = { payload: EventPayload; provider: string };

const TEMPLATES: Record<string, (ctx: TemplateCtx) => BotMessage | null> = {
  // ── کاربران ──
  USER_REGISTERED: ({ payload: p }) => ({
    text: clamp(
      `👤 <b>ثبت‌نام کاربر جدید</b>\n\n` +
      `نام: ${esc(str(p, "name")) || "—"}\n` +
      `شماره: <code>${esc(str(p, "phone"))}</code>\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده کاربران", siteUrl("/#/admin/users"))],
  }),
  AGENT_REGISTERED: ({ payload: p }) => ({
    text: clamp(
      `💼 <b>ثبت‌نام مشاور املاک</b>\n\n` +
      `نام: ${esc(str(p, "name")) || "—"}\n` +
      `شماره: <code>${esc(str(p, "phone"))}</code>\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده مشاوران", siteUrl("/#/admin/agents"))],
  }),
  OWNER_REGISTERED: ({ payload: p }) => ({
    text: clamp(
      `🏠 <b>ثبت‌نام مالک</b>\n\n` +
      `نام: ${esc(str(p, "name")) || "—"}\n` +
      `شماره: <code>${esc(str(p, "phone"))}</code>\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده کاربران", siteUrl("/#/admin/users"))],
  }),
  USER_PROFILE_UPDATED: ({ payload: p }) => ({
    text: clamp(
      `✏️ <b>تغییر اطلاعات حساب</b>\n\n` +
      `کاربر: ${esc(str(p, "name")) || "—"} (<code>${esc(str(p, "phone"))}</code>)\n` +
      `فیلدها: ${esc(str(p, "fields"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),
  USER_RECOVERY_REQUEST: ({ payload: p }) => ({
    text: clamp(
      `🛟 <b>درخواست بازیابی حساب</b>\n\n` +
      `شماره: <code>${esc(str(p, "phone"))}</code>\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),

  // ── املاک ──
  LISTING_CREATED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`🆕 <b>ملک جدید ثبت شد</b>\n\n${listingLine(lp)}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: listingButtons(lp),
    };
  },
  LISTING_SUBMITTED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`📩 <b>ملک برای تأیید ارسال شد</b>\n\n${listingLine(lp)}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: [
        ...(lp.id ? [
          { text: "✅ تأیید", callbackData: `appr:${lp.id}` },
          { text: "❌ رد", callbackData: `rejq:${lp.id}` },
        ] as InlineButton[] : []),
        btn(" مشاهده ملک", listingLink(lp.id ?? "")),
      ].flat(),
    };
  },
  LISTING_APPROVED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`✅ <b>ملک تأیید شد</b>\n\n${listingLine(lp)}\nتوسط: ${esc(str(p, "actor"))}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: listingButtons(lp),
    };
  },
  LISTING_REJECTED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`❌ <b>ملک رد شد</b>\n\n${listingLine(lp)}\nدلیل: ${esc(str(p, "reason")) || "—"}\nتوسط: ${esc(str(p, "actor"))}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: listingButtons(lp),
    };
  },
  LISTING_PUBLISHED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`📣 <b>ملک منتشر شد</b>\n\n${listingLine(lp)}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: listingButtons(lp),
    };
  },
  LISTING_DISABLED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`⏸ <b>ملک غیرفعال شد</b>\n\n${listingLine(lp)}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: listingButtons(lp),
    };
  },
  LISTING_ARCHIVED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`🗄 <b>ملک آرشیو شد</b>\n\n${listingLine(lp)}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: listingButtons(lp),
    };
  },
  LISTING_EDITED: ({ payload: p }) => {
    const lp = p as unknown as ListingCtx;
    return {
      text: clamp(`✏️ <b>ملک ویرایش شد</b>\n\n${listingLine(lp)}\nزمان: ${faDateTime(str(p, "at"))}`),
      buttons: listingButtons(lp),
    };
  },
  LISTING_REPORTED: ({ payload: p }) => ({
    text: clamp(
      `🚩 <b>گزارش تخلف ملک</b>\n\n` +
      `ملک: ${esc(str(p, "title"))} (<code>${esc(str(p, "code"))}</code>)\n` +
      `دلیل: ${esc(str(p, "reason"))}\n` +
      `توضیح: ${esc(str(p, "detail")) || "—"}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" بررسی در پنل", siteUrl("/#/admin/requests"))],
  }),
  LISTING_VERIFICATION_REQUESTED: ({ payload: p }) => ({
    text: [
      `🔍 <b>درخواست اعتبارسنجی جدید</b>`,
      ``,
      `ملک: <b>${esc(str(p, "title"))}</b> (<code>${esc(str(p, "code"))}</code>)`,
      `مورد: <b>${esc(str(p, "kindLabel"))}</b>`,
      ``,
      `برای بررسی به پنل مدیریت بروید.`,
    ].join("\n"),
    keyboard: [[{ text: "پنل مدیریت", url: adminPanelLink() }]],
  }),
  LISTING_VERIFICATION_VERIFIED: ({ payload: p }) => ({
    text: [
      `✅ <b>اعتبارسنجی تأیید شد</b>`,
      ``,
      `ملک: <b>${esc(str(p, "title"))}</b> (<code>${esc(str(p, "code"))}</code>)`,
      `مورد: <b>${esc(str(p, "kindLabel"))}</b>`,
      str(p, "expiresAt") ? `اعتبار تا: ${esc(String(p["expiresAt"]).slice(0, 10))}` : "",
    ].filter(Boolean).join("\n"),
    keyboard: [[{ text: "مشاهده ملک", url: listingLink(str(p, "id") || "") }]],
  }),
  LISTING_VERIFICATION_REJECTED: ({ payload: p }) => ({
    text: [
      `❌ <b>اعتبارسنجی رد شد</b>`,
      ``,
      `ملک: <b>${esc(str(p, "title"))}</b> (<code>${esc(str(p, "code"))}</code>)`,
      `مورد: <b>${esc(str(p, "kindLabel"))}</b>`,
      str(p, "note") ? `دلیل: ${esc(str(p, "note"))}` : "",
    ].filter(Boolean).join("\n"),
  }),

  // ── درخواست‌های مشتریان ──
  CONTACT_REQUEST: ({ payload: p }) => ({
    text: clamp(
      `📞 <b>درخواست جدید مشتری</b>\n\n` +
      `نام: ${esc(str(p, "name"))}\n` +
      `تلفن: <code>${esc(str(p, "phone"))}</code>\n` +
      `موضوع: ${esc(str(p, "subject")) || "—"}\n` +
      `ملک: ${esc(str(p, "propertyTitle")) || "—"}\n` +
      `خلاصه پیام: ${esc(str(p, "excerpt"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده درخواست‌ها", siteUrl("/#/admin/requests"))],
  }),
  VISIT_REQUESTED: ({ payload: p }) => ({
    text: clamp(
      `📅 <b>درخواست بازدید جدید</b>\n\n` +
      `ملک: ${esc(str(p, "propertyTitle"))} (<code>${esc(str(p, "code"))}</code>)\n` +
      `متقاضی: ${esc(str(p, "name"))} — <code>${esc(str(p, "phone"))}</code>\n` +
      `زمان پیشنهادی: ${esc(str(p, "preferredAt")) || "—"}\n` +
      `زمان ثبت: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده بازدیدها", siteUrl("/#/admin/requests"))],
  }),
  PROPERTY_REPORT_LEAD: ({ payload: p }) => ({
    text: clamp(`📈 <b>سرنخ جدید</b>\n\n${esc(str(p, "summary"))}\nزمان: ${faDateTime(str(p, "at"))}`),
    buttons: [btn(" پنل مدیریت", siteUrl("/#/admin"))],
  }),
  PROPERTY_REQUEST_CREATED: ({ payload: p }) => ({
    text: clamp(
      `🧭 <b>درخواست جدید بازار معکوس</b>\n\n` +
      `درخواست‌دهنده: ${esc(str(p, "name"))} — <code>${esc(str(p, "phone"))}</code>\n` +
      `خواسته: ${esc(str(p, "kind"))}\n` +
      `بودجه: ${esc(str(p, "budget"))}\n` +
      `شناسه: <code>${esc(str(p, "requestId"))}</code>\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده درخواست‌ها", siteUrl("/#/requests"))],
  }),

  // ── پشتیبانی آنلاین ──
  SUPPORT_CONVERSATION_CREATED: ({ payload: p }) => ({
    text: clamp(
      `💬 <b>گفتگوی پشتیبانی جدید</b>\n\n` +
      `شناسه گفتگو: <code>${esc(str(p, "conversationId"))}</code>\n` +
      `کاربر: ${esc(str(p, "userName")) || "مهمان"}\n` +
      `موضوع: ${esc(str(p, "subject")) || "—"}\n` +
      `دسته: ${esc(str(p, "category"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده گفتگو", siteUrl("/#/admin/support"))],
  }),
  SUPPORT_NEW_CUSTOMER_MESSAGE: ({ payload: p }) => ({
    text: clamp(
      `💬 <b>پیام جدید مشتری</b>\n\n` +
      `شناسه گفتگو: <code>${esc(str(p, "conversationId"))}</code>\n` +
      `کاربر: ${esc(str(p, "userName")) || "مهمان"}\n` +
      `متن پیام: ${esc(str(p, "excerpt"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" پاسخ در پنل", siteUrl("/#/admin/support"))],
  }),
  SUPPORT_AGENT_REPLIED: ({ payload: p }) => ({
    text: clamp(
      `✅ <b>پاسخ کارشناس ثبت شد</b>\n\n` +
      `شناسه گفتگو: <code>${esc(str(p, "conversationId"))}</code>\n` +
      `کارشناس: ${esc(str(p, "agentName"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),
  SUPPORT_ASSIGNED: ({ payload: p }) => ({
    text: clamp(
      `👤 <b>گفتگو به اپراتور ارجاع شد</b>\n\n` +
      `شناسه گفتگو: <code>${esc(str(p, "conversationId"))}</code>\n` +
      `اپراتور: ${esc(str(p, "agentName")) || "—"}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" مشاهده گفتگو", siteUrl("/#/admin/support"))],
  }),
  SUPPORT_CLOSED: ({ payload: p }) => ({
    text: clamp(
      `🔒 <b>گفتگو بسته شد</b>\n\n` +
      `شناسه گفتگو: <code>${esc(str(p, "conversationId"))}</code>\n` +
      `کاربر: ${esc(str(p, "userName")) || "—"}\n` +
      `توسط: ${esc(str(p, "actor"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),
  SUPPORT_UNANSWERED_WARNING: ({ payload: p }) => ({
    text: clamp(
      `⚠️ <b>گفتگوی بدون پاسخ</b>\n\n` +
      `شناسه گفتگو: <code>${esc(str(p, "conversationId"))}</code>\n` +
      `${esc(str(p, "summary"))}\n` +
      `آخرین پیام: ${faDateTime(str(p, "lastMessageAt"))}`
    ),
    buttons: [btn(" پاسخ در پنل", siteUrl("/#/admin/support"))],
  }),

  // ── پرداخت و امور مالی ──
  PAYMENT_SUCCEEDED: ({ payload: p }) => ({
    text: clamp(
      `💳 <b>پرداخت موفق</b>\n\n` +
      `مبلغ: ${shortMoney(num(p, "amount") ?? 0)}\n` +
      `کد رهگیری: <code>${esc(str(p, "refId")) || "—"}</code>\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
    buttons: [btn(" تراکنش‌ها", siteUrl("/#/admin"))],
  }),
  PAYMENT_FAILED: ({ payload: p }) => ({
    text: clamp(
      `⚠️ <b>پرداخت ناموفق</b>\n\n` +
      `مبلغ: ${shortMoney(num(p, "amount") ?? 0)}\n` +
      `علت: ${esc(str(p, "reason")) || "—"}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),
  REFUND_CREATED: ({ payload: p }) => ({
    text: clamp(
      `↩️ <b>بازگشت وجه ثبت شد</b>\n\n` +
      `مبلغ: ${shortMoney(num(p, "amount") ?? 0)}\n` +
      `دلیل: ${esc(str(p, "reason")) || "—"}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),

  // ── امنیت و سلامت سایت ──
  SECURITY_LOGIN_SUSPICIOUS: ({ payload: p }) => ({
    text: clamp(
      `🔐 <b>تلاش مشکوک ورود</b>\n\n` +
      `شماره: <code>${esc(str(p, "phone"))}</code>\n` +
      `${esc(str(p, "summary"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),
  SYSTEM_ERROR: ({ payload: p }) => ({
    text: clamp(
      `🚨 <b>خطای مهم سرور</b>\n\n` +
      `مسیر: <code>${esc(str(p, "path"))}</code>\n` +
      `خطا: ${esc(str(p, "message"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),
  UPLOAD_ERROR: ({ payload: p }) => ({
    text: clamp(
      `📤 <b>خطای آپلود فایل</b>\n\n` +
      `فایل: ${esc(str(p, "fileName"))}\n` +
      `خطا: ${esc(str(p, "message"))}\n` +
      `زمان: ${faDateTime(str(p, "at"))}`
    ),
  }),
};

/** Render the message for an event; null = nothing configured for it. */
export function renderEvent(eventKey: string, payload: EventPayload): BotMessage | null {
  const tpl = TEMPLATES[eventKey];
  if (!tpl) return null;
  const rendered = tpl({ payload, provider: "" });
  if (!rendered) return null;
  return { ...rendered, disablePreview: true };
}

// ─────────────────── Command reply helpers ───────────────────

export function commandReply(text: string, buttons?: InlineButton[]): BotMessage {
  return { text: clamp(text), buttons, disablePreview: true };
}

export function confirmApproveKeyboard(propertyId: string): InlineButton[] {
  return [
    { text: "✅ تأیید نهایی", callbackData: `appr:${propertyId}` },
    { text: "❌ لغو عملیات", callbackData: `cncl:${propertyId}` },
  ];
}

export { clamp as clampMessage };
