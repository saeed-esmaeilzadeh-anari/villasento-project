import { db } from "@/lib/db";
import { interpolateTemplate, sanitizeNotificationUrl } from "./types";

/**
 * Template service — one reusable template per notification scenario, fully
 * editable from the admin panel. Defaults are Persian and seeded on first
 * use (idempotent upserts from the scheduler).
 */

export type DefaultTemplate = {
  key: string;
  channel: string;
  title: string;
  body: string;
  urlTemplate: string;
};

export const DEFAULT_TEMPLATES: DefaultTemplate[] = [
  {
    key: "new_listing_in_region",
    channel: "ALL",
    title: "ملک جدید در {region}",
    body: "یک ویلا جدید در {region} ثبت شد: {title}.",
    urlTemplate: "/property/{code}",
  },
  {
    key: "price_drop",
    channel: "ALL",
    title: "کاهش قیمت ملک نشان‌شده",
    body: "قیمت «{title}» به {price} رسید — از نشان‌شده‌های شما.",
    urlTemplate: "/property/{code}",
  },
  {
    key: "saved_search_match",
    channel: "ALL",
    title: "ملک جدید مطابق جست‌وجوی شما",
    body: "«{title}» در {region} با جست‌وجوی ذخیره‌شده شما هم‌خوانی دارد.",
    urlTemplate: "/property/{code}",
  },
  {
    key: "incomplete_submission",
    channel: "ALL",
    title: "ثبت ملک شما نیمه‌کاره مانده است",
    body: "ثبت ملک «{title}» کامل نشده است؛ با چند کلیک آن را منتشر کنید.",
    urlTemplate: "/new-listing",
  },
  {
    key: "listing_update",
    channel: "ALL",
    title: "به‌روزرسانی ملک مورد علاقه",
    body: "اطلاعات ملک «{title}» به‌روزرسانی شد.",
    urlTemplate: "/property/{code}",
  },
  {
    key: "recommendation",
    channel: "ALL",
    title: "پیشنهاد ویلاسنتو",
    body: "بر اساس بازدیدهای شما: «{title}» در {region}.",
    urlTemplate: "/property/{code}",
  },
  {
    key: "campaign_generic",
    channel: "ALL",
    title: "{title}",
    body: "{body}",
    urlTemplate: "{url}",
  },
];

/** Seed any missing default templates (idempotent). */
export async function ensureDefaultTemplates(): Promise<void> {
  for (const template of DEFAULT_TEMPLATES) {
    await db.retargetingTemplate.upsert({
      where: { key: template.key },
      create: { ...template },
      update: {},
    });
  }
}

export type RenderedNotification = {
  title: string;
  body: string;
  url: string;
};

/**
 * Render a template by key with variables. Falls back to the built-in
 * default when the row was deleted, and never throws — a broken template
 * must not break the calling business flow.
 */
export async function renderTemplate(
  key: string,
  vars: Record<string, string> = {},
  fallback?: { title: string; body: string; url?: string }
): Promise<RenderedNotification> {
  const row = await db.retargetingTemplate.findUnique({ where: { key } }).catch(() => null);
  const base = row && row.enabled
    ? { title: row.title, body: row.body, urlTemplate: row.urlTemplate }
    : fallback
      ? { title: fallback.title, body: fallback.body, urlTemplate: fallback.url ?? "{url}" }
      : null;
  if (!base) {
    const def = DEFAULT_TEMPLATES.find((t) => t.key === key);
    if (!def) return { title: "ویلاسنتو", body: "اعلان جدید", url: "/" };
    return {
      title: interpolateTemplate(def.title, vars),
      body: interpolateTemplate(def.body, vars),
      url: sanitizeNotificationUrl(interpolateTemplate(def.urlTemplate, vars)),
    };
  }
  return {
    title: interpolateTemplate(base.title, vars),
    body: interpolateTemplate(base.body, vars),
    url: sanitizeNotificationUrl(interpolateTemplate(base.urlTemplate, vars), process.env.NEXT_PUBLIC_SITE_URL),
  };
}

export async function listTemplates() {
  return db.retargetingTemplate.findMany({ orderBy: { key: "asc" } });
}
