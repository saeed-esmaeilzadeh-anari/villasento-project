/**
 * QA test-data seeder for the «بازاریابی و جذب سرنخ» module — ISOLATED,
 * IDEMPOTENT, REPEATABLE.
 *
 * Safety contract (see docs/qa-marketing.md):
 *  - Every seeded row is marked: MarketingLead.sourceRef starts with
 *    "qa-test:" AND adminNotes contains the QA_MARKER, so the companion
 *    cleanup script can remove ONLY these records.
 *  - Phones are FICTIONAL (0933 000xxx series) — never real numbers.
 *  - The standalone runner REFUSES to touch a DATABASE_URL that does not
 *    look isolated (tmp/qa/test) unless QA_FORCE=1 is explicitly set.
 *  - No real provider is contacted; no campaign is dispatched here.
 *
 * Run (isolated temp DB):
 *   DATABASE_URL=file:/tmp/villasento-qa.db npx prisma db push --skip-generate \
 *     && npm run qa:marketing:seed
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

export const QA_MARKER = "QA_TEST_20261225";
export const QA_SOURCE_REF = "qa-test:20261225";

// Deterministic fictional phone series (0933 is a valid Irancell prefix).
const phone = (n) => `+98933${String(n).padStart(7, "0")}`;

export const QA_ACTORS = {
  SUPER: { id: "qa-u-super", role: "SUPER_ADMIN", phone: "09120000901", fullName: "کاربر آزمایشی مدیر ارشد" },
  ADMIN: { id: "qa-u-admin", role: "ADMIN", phone: "09120000902", fullName: "کاربر آزمایشی مدیر" },
  AGENT: { id: "qa-u-agent", role: "AGENT", phone: "09120000903", fullName: "کاربر آزمایشی کارشناس" },
  CUSTOMER: { id: "qa-u-cust", role: "CUSTOMER", phone: "09120000904", fullName: "کاربر آزمایشی مشتری" },
};

// ── The deterministic critical dataset (30 leads) + 6 extras ──────
// Groups (per QA plan):
//   ELIGIBLE-10  → valid consent + addressable status
//   NOCONSENT-5  → consent UNKNOWN (audience query filters them out)
//   REVOKED-3    → consent REVOKED (never treated as granted)
//   BLOCKED-3    → status BLOCKED
//   UNSUB-2      → status UNSUBSCRIBED
//   WRONGST-3    → NEW / PENDING_REVIEW / CONVERTED (not addressable)
//   SUPPRESSED-2 → consent GRANTED but on MessageSuppression
//   FREQCAP-2    → consent GRANTED but seeded SENT messages today
//   EXTRA E1-E6  → city/category/channel variants + RESPONDED lane
export const QA_LEADS = [
  // ── 10 leads with valid consent, otherwise eligible ──
  { key: "EL1", phone: phone(1), fullName: "علی محمدی", city: "مشهد", source: "WEBSITE_FORM", status: "QUALIFIED", consent: "GRANTED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا" },
  { key: "EL2", phone: phone(2), fullName: "زهرا کریمی", city: "جاده سنتو", source: "OWNER_REGISTRATION", status: "QUALIFIED", consent: "GRANTED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا" },
  { key: "EL3", phone: phone(3), fullName: "حسین رضایی", city: "شاهنامه", source: "SUBSCRIPTION_FORM", status: "QUALIFIED", consent: "GRANTED", category: "مالک ویلای اجاره‌ای", propertyType: "ویلا" },
  { key: "EL4", phone: phone(4), fullName: "مریم حسینی", city: "رضویه", source: "CSV_IMPORT", status: "CONTACT_APPROVED", consent: "GRANTED", category: "مشاور املاک", propertyType: "دفتر مشاوره" },
  { key: "EL5", phone: phone(5), fullName: "رضا قاسمی", city: "چهارفصل", source: "WEBSITE_FORM", status: "CONTACT_APPROVED", consent: "GRANTED", category: "مالک ویلای فروشی", propertyType: "ویلا" },
  { key: "EL6", phone: phone(6), fullName: "فاطمه نوری", city: "مشهد", source: "SUBSCRIPTION_FORM", status: "QUALIFIED", consent: "GRANTED", category: "متقاضی اجاره روزانه", propertyType: "باغ ویلا" },
  { key: "EL7", phone: phone(7), fullName: "مهدی احمدی", city: "جاده سنتو", source: "MANUAL", status: "QUALIFIED", consent: "GRANTED", category: "متقاضی خرید ویلا", propertyType: "ویلا" },
  { key: "EL8", phone: phone(8), fullName: "سارا موسوی", city: "شاهنامه", source: "OWNER_REGISTRATION", status: "CONTACT_APPROVED", consent: "GRANTED", category: "متقاضی اجاره روزانه", propertyType: "باغ ویلا" },
  { key: "EL9", phone: phone(9), fullName: "امیر عبادی", city: "رضویه", source: "API_INTEGRATION", status: "QUALIFIED", consent: "GRANTED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا" },
  { key: "EL10", phone: phone(10), fullName: "نگار سلیمی", city: "چهارفصل", source: "WEBSITE_FORM", status: "QUALIFIED", consent: "GRANTED", category: "مشاور املاک", propertyType: "دفتر مشاوره" },
  // ── 5 leads WITHOUT consent (UNKNOWN) ──
  { key: "NC1", phone: phone(11), fullName: "کاربر بی‌رضایت یک", city: "مشهد", source: "CSV_IMPORT", status: "QUALIFIED", consent: "UNKNOWN", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا" },
  { key: "NC2", phone: phone(12), fullName: "کاربر بی‌رضایت دو", city: "جاده سنتو", source: "OPPORTUNITY_REVIEW", status: "QUALIFIED", consent: "UNKNOWN", category: "مالک ویلای اجاره‌ای", propertyType: "ویلا" },
  { key: "NC3", phone: phone(13), fullName: "کاربر بی‌رضایت سه", city: "شاهنامه", source: "MANUAL", status: "QUALIFIED", consent: "UNKNOWN", category: "متقاضی زمین", propertyType: "زمین" },
  { key: "NC4", phone: phone(14), fullName: "کاربر بی‌رضایت چهار", city: "رضویه", source: "WEBSITE_FORM", status: "QUALIFIED", consent: "UNKNOWN", category: "متقاضی اجاره روزانه", propertyType: "باغ ویلا" },
  { key: "NC5", phone: phone(15), fullName: "کاربر بی‌رضایت پنج", city: "چهارفصل", source: "OWNER_REGISTRATION", status: "QUALIFIED", consent: "UNKNOWN", category: "مالک ویلای فروشی", propertyType: "ویلا" },
  // ── 3 leads with REVOKED consent (revoked is NEVER granted) ──
  { key: "RV1", phone: phone(16), fullName: "کاربر لغو‌رضایت یک", city: "مشهد", source: "SUBSCRIPTION_FORM", status: "QUALIFIED", consent: "REVOKED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا" },
  { key: "RV2", phone: phone(17), fullName: "کاربر لغو‌رضایت دو", city: "شاهنامه", source: "SUBSCRIPTION_FORM", status: "QUALIFIED", consent: "REVOKED", category: "متقاضی خرید ویلا", propertyType: "ویلا" },
  { key: "RV3", phone: phone(18), fullName: "کاربر لغو‌رضایت سه", city: "جاده سنتو", source: "WEBSITE_FORM", status: "QUALIFIED", consent: "REVOKED", category: "مشاور املاک", propertyType: "دفتر مشاوره" },
  // ── 3 BLOCKED leads ──
  { key: "BL1", phone: phone(19), fullName: "کاربر مسدود یک", city: "مشهد", source: "MANUAL", status: "BLOCKED", consent: "GRANTED", category: "متقاضی اجاره روزانه", propertyType: "باغ ویلا" },
  { key: "BL2", phone: phone(20), fullName: "کاربر مسدود دو", city: "رضویه", source: "CSV_IMPORT", status: "BLOCKED", consent: "GRANTED", category: "مالک ویلای فروشی", propertyType: "ویلا" },
  { key: "BL3", phone: phone(21), fullName: "کاربر مسدود سه", city: "چهارفصل", source: "WEBSITE_FORM", status: "BLOCKED", consent: "GRANTED", category: "متقاضی زمین", propertyType: "زمین" },
  // ── 2 UNSUBSCRIBED leads (opted out via link) ──
  { key: "UN1", phone: phone(22), fullName: "کاربر لغو‌اشتراک یک", city: "شاهنامه", source: "SUBSCRIPTION_FORM", status: "UNSUBSCRIBED", consent: "GRANTED", category: "مالک ویلای اجاره‌ای", propertyType: "ویلا", suppressed: { reason: "UNSUBSCRIBED", source: "UNSUBSCRIBE_LINK" } },
  { key: "UN2", phone: phone(23), fullName: "کاربر لغو‌اشتراک دو", city: "مشهد", source: "OWNER_REGISTRATION", status: "UNSUBSCRIBED", consent: "GRANTED", category: "متقاضی اجاره روزانه", propertyType: "باغ ویلا", suppressed: { reason: "UNSUBSCRIBED", source: "UNSUBSCRIBE_LINK" } },
  // ── 3 leads in statuses NOT addressable for marketing ──
  { key: "WS1", phone: phone(24), fullName: "کاربر وضعیت جدید", city: "جاده سنتو", source: "WEBSITE_FORM", status: "NEW", consent: "GRANTED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا", dayOffset: 2 },
  { key: "WS2", phone: phone(25), fullName: "کاربر در انتظار بررسی", city: "رضویه", source: "CSV_IMPORT", status: "PENDING_REVIEW", consent: "GRANTED", category: "متقاضی زمین", propertyType: "زمین" },
  { key: "WS3", phone: phone(26), fullName: "کاربر تبدیل‌شده", city: "شاهنامه", source: "OWNER_REGISTRATION", status: "CONVERTED", consent: "GRANTED", category: "مالک ویلای فروشی", propertyType: "ویلا" },
  // ── 2 SUPPRESSED leads (consent GRANTED, on suppression list) ──
  { key: "SP1", phone: phone(27), fullName: "کاربر مسدودشده یک", city: "مشهد", source: "SUBSCRIPTION_FORM", status: "QUALIFIED", consent: "GRANTED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا", suppressed: { reason: "UNSUBSCRIBED", source: "UNSUBSCRIBE_LINK" } },
  { key: "SP2", phone: phone(28), fullName: "کاربر مسدودشده دو", city: "چهارفصل", source: "WEBSITE_FORM", status: "QUALIFIED", consent: "GRANTED", category: "مالک ویلای اجاره‌ای", propertyType: "ویلا", suppressed: { reason: "ADMIN", source: "ADMIN" } },
  // ── 2 leads ABOVE the daily frequency cap (seeded SENT messages today) ──
  { key: "FC1", phone: phone(29), fullName: "کاربر سقف‌فراوانی یک", city: "رضویه", source: "MANUAL", status: "QUALIFIED", consent: "GRANTED", category: "متقاضی خرید ویلا", propertyType: "ویلا", freqSent: 2 },
  { key: "FC2", phone: phone(30), fullName: "کاربر سقف‌فراوانی دو", city: "جاده سنتو", source: "API_INTEGRATION", status: "QUALIFIED", consent: "GRANTED", category: "متقاضی اجاره روزانه", propertyType: "باغ ویلا", freqSent: 2 },
  // ── 6 extras for city / category / channel variants ──
  { key: "EX1", phone: phone(31), fullName: "کاربر آزمایشی سنتو", city: "جاده سنتو", source: "OWNER_REGISTRATION", status: "CONTACT_APPROVED", consent: "GRANTED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا" },
  { key: "EX2", phone: phone(32), fullName: "کاربر آزمایشی شاهنامه", city: "شاهنامه", source: "CSV_IMPORT", status: "QUALIFIED", consent: "GRANTED", category: "مالک ویلای اجاره‌ای", propertyType: "ویلا استخردار" },
  { key: "EX3", phone: phone(33), fullName: "کاربر آزمایشی رضویه", city: "رضویه", source: "WEBSITE_FORM", status: "MESSAGE_SENT", consent: "GRANTED", category: "مشاور املاک", propertyType: "دفتر مشاوره" },
  { key: "EX4", phone: phone(34), fullName: "کاربر آزمایشی چهارفصل", city: "چهارفصل", source: "SUBSCRIPTION_FORM", status: "QUALIFIED", consent: "UNKNOWN", category: "متقاضی اجاره روزانه", propertyType: "باغ ویلا" },
  { key: "EX5", phone: phone(35), fullName: "کاربر آزمایشی بازگشتی", city: "مشهد", source: "SUBSCRIPTION_FORM", status: "UNSUBSCRIBED", consent: "GRANTED", category: "مالک ویلای فروشی", propertyType: "ویلا", suppressed: { reason: "UNSUBSCRIBED", source: "UNSUBSCRIBE_LINK" } },
  { key: "EX6", phone: phone(36), fullName: "کاربر آزمایشی پاسخ‌داده", city: "رضویه", source: "WEBSITE_FORM", status: "RESPONDED", consent: "GRANTED", category: "متقاضی زمین", propertyType: "زمین" },
];

// ── 5 realistic Persian marketing templates (QA-only keys) ────────
export const QA_TEMPLATES = [
  { key: "qa-intro-garden-owner", name: "معرفی ویلاسنتو به مالک باغ‌ویلا", body: "سلام {{firstName}} عزیز 🌹\nویلاسنتو پلتفرم تخصصی اجاره باغ‌ویلا در مشهد است و آگهی {{propertyType}} شما در منطقه {{city}} می‌تواند به هزاران متقاضی برسد.\n{{websiteUrl}}" },
  { key: "qa-invite-free-listing", name: "دعوت به ثبت رایگان آگهی", body: "{{firstName}} عزیز، ثبت آگهی در ویلاسنتو کاملاً رایگان است؛ همین امروز ملک خود را در {{city}} در معرض دید بگذارید.\n{{websiteUrl}}" },
  { key: "qa-services-rental-owner", name: "معرفی خدمات به مالک ویلای اجاره‌ای", body: "{{firstName}} عزیز، ویلاسنتو تقویم رزرو، قرارداد آنلاین و پشتیبانی کامل برای اجاره ویلا شما در {{city}} فراهم می‌کند.\n{{websiteUrl}}" },
  { key: "qa-followup-applicant", name: "پیگیری متقاضی", body: "{{firstName}} عزیز، هنوز ویلا مورد نظرتان در {{city}} را پیدا نکرده‌اید؟ جدیدترین گزینه‌ها را هر روز در ویلاسنتو ببینید.\n{{websiteUrl}}" },
  { key: "qa-followup-after-listing", name: "پیام پیگیری پس از ثبت آگهی", body: "{{firstName}} عزیز، آگهی {{propertyType}} شما در {{city}} ثبت شد. برای بازدید بیشتر، تصاویر را کامل کنید.\n{{websiteUrl}}" },
];

const QA_FOOTER =
  "\n\n—\nاگر تمایل به دریافت پیام‌های ویلاسنتو ندارید، لغو اشتراک: {{unsubscribeUrl}}";

const NOTE = `${QA_MARKER} | داده آزمایشی خودکار — هرگونه شباهت با اطلاعات واقعی تصادفی است`;

/**
 * Seeds the QA dataset. Idempotent: safe to run repeatedly.
 * `opts.keys` (RegExp on spec.key) seeds a SUBSET — used by the QA suite to
 * keep the critical 30-lead case deterministic before seeding the extras.
 */
export async function seedQaData(db, opts = {}) {
  const leadSpecs = opts.keys ? QA_LEADS.filter((l) => opts.keys.test(l.key)) : QA_LEADS;
  const summary = { leads: 0, consents: 0, suppressions: 0, seededMessages: 0, templates: 0, users: 0 };

  // 0) QA actor user rows (AuditLog FK needs real users)
  for (const u of Object.values(QA_ACTORS)) {
    await db.user.upsert({
      where: { id: u.id },
      create: { id: u.id, phone: u.phone, fullName: u.fullName, role: u.role },
      update: { fullName: u.fullName, role: u.role },
    });
    summary.users++;
  }

  // 1) Leads + consent ledger + suppressions + seeded SENT messages
  const now = new Date();
  for (const spec of leadSpecs) {
    const leadRow = {
      phoneE164: spec.phone,
      fullName: spec.fullName,
      city: spec.city,
      province: "خراسان رضوی",
      propertyType: spec.propertyType ?? null,
      propertyLocation: spec.city,
      source: spec.source,
      sourceRef: `${QA_SOURCE_REF}:${spec.key}`,
      status: spec.status,
      category: spec.category,
      adminNotes: NOTE,
      consentStatus: spec.consent,
      consentSource: spec.consent === "GRANTED" ? "OPTIN_FORM" : spec.consent === "REVOKED" ? "UNSUBSCRIBE_LINK" : null,
      consentAt: spec.consent === "UNKNOWN" ? null : now,
      consentVersion: spec.consent === "UNKNOWN" ? null : "2026-12-24",
      createdById: QA_ACTORS.ADMIN.id,
      lastInteractionAt: now,
      ...(spec.dayOffset ? { createdAt: new Date(now.getTime() - spec.dayOffset * 86400000) } : {}),
    };
    const lead = await db.marketingLead.upsert({
      where: { phoneE164: spec.phone },
      create: leadRow,
      update: leadRow,
    });
    summary.leads++;

    // Append-only consent ledger rows (only when missing → idempotent).
    const existingConsents = await db.marketingConsent.count({ where: { leadId: lead.id } });
    if (existingConsents === 0) {
      if (spec.consent === "GRANTED") {
        await db.marketingConsent.create({
          data: {
            leadId: lead.id, granted: true, channel: "ALL", source: "OPTIN_FORM",
            textVersion: "2026-12-24", evidence: JSON.stringify({ qaTest: QA_MARKER, seedKey: spec.key }),
            actorType: "LEAD_SELF",
          },
        });
        summary.consents++;
      } else if (spec.consent === "REVOKED") {
        await db.marketingConsent.create({
          data: {
            leadId: lead.id, granted: true, channel: "ALL", source: "OPTIN_FORM",
            textVersion: "2026-12-24", evidence: JSON.stringify({ qaTest: QA_MARKER, seedKey: spec.key, phase: "initial-grant" }),
            actorType: "LEAD_SELF",
          },
        });
        await db.marketingConsent.create({
          data: {
            leadId: lead.id, granted: false, channel: "ALL", source: "UNSUBSCRIBE_LINK",
            textVersion: "2026-12-24", evidence: JSON.stringify({ qaTest: QA_MARKER, seedKey: spec.key, phase: "later-revoke" }),
            actorType: "LEAD_SELF",
          },
        });
        summary.consents += 2;
      }
      await db.leadHistoryEvent.create({
        data: { leadId: lead.id, type: "CREATED", detail: JSON.stringify({ source: spec.source, qaTest: QA_MARKER }), actorId: QA_ACTORS.ADMIN.id },
      });
    }

    // Global suppression rows (idempotent upsert by phoneE164).
    if (spec.suppressed) {
      await db.messageSuppression.upsert({
        where: { phoneE164: spec.phone },
        create: {
          phoneE164: spec.phone, leadId: lead.id, reason: spec.suppressed.reason,
          channel: "ALL", source: spec.suppressed.source,
          detail: JSON.stringify({ qaTest: QA_MARKER, seedKey: spec.key }),
        },
        update: { leadId: lead.id, reason: spec.suppressed.reason, detail: JSON.stringify({ qaTest: QA_MARKER, seedKey: spec.key }) },
      });
      summary.suppressions++;
    }

    // Seeded provider-SENT messages TODAY → frequency-cap above default cap=1.
    if (spec.freqSent) {
      const existing = await db.outboundMessage.count({ where: { dedupeKey: { startsWith: `qa-seed:freqcap:${spec.key}:` } } });
      for (let i = existing; i < spec.freqSent; i++) {
        await db.outboundMessage.create({
          data: {
            campaignId: null, recipientId: null, leadId: lead.id, channel: "SMS",
            provider: "QA_SEED", toMask: lead.phoneE164.replace(/^(.\+\d{5})\d{5}/, "$1*****").slice(0, 20),
            bodySnapshot: `${QA_MARKER} seeded historical message`, status: "SENT",
            attempts: 1, maxAttempts: 3, sentAt: now,
            dedupeKey: `qa-seed:freqcap:${spec.key}:${i}`,
          },
        });
        summary.seededMessages++;
      }
    }
  }

  // 2) QA templates (idempotent by key)
  for (const t of QA_TEMPLATES) {
    await db.marketingTemplate.upsert({
      where: { key: t.key },
      create: { key: t.key, name: t.name, body: t.body, channel: "ALL", placeholders: JSON.stringify(["firstName", "city", "propertyType", "websiteUrl"]), unsubscribeFooter: QA_FOOTER, enabled: true },
      update: { name: t.name, body: t.body, enabled: true },
    });
    summary.templates++;
  }

  // 3) Default business template (exact approved text) — idempotent
  const { DEFAULT_TEMPLATE_BODY, DEFAULT_TEMPLATE_KEY, DEFAULT_TEMPLATE_NAME, DEFAULT_TEMPLATE_FOOTER } =
    await import("../src/lib/marketing/constants.ts");
  await db.marketingTemplate.upsert({
    where: { key: DEFAULT_TEMPLATE_KEY },
    create: {
      key: DEFAULT_TEMPLATE_KEY, name: DEFAULT_TEMPLATE_NAME, body: DEFAULT_TEMPLATE_BODY,
      unsubscribeFooter: DEFAULT_TEMPLATE_FOOTER,
      placeholders: JSON.stringify(["firstName", "websiteUrl", "unsubscribeUrl"]),
      isDefault: true, enabled: true,
    },
    update: {},
  });
  summary.templates++;

  return summary;
}

// ── Standalone runner with isolation guard ────────────────────────
// NOTE: compared by FILENAME (not import.meta.url) so that esbuild-bundled
// test suites importing this module never trigger the standalone runner.
const isStandaloneRun = process.argv[1] && path.basename(process.argv[1]) === "qa-marketing-seed.mjs";
if (isStandaloneRun) {
  const url = process.env.DATABASE_URL ?? "";
  // Hard reject: paths that look like the real database are NEVER seedable,
  // not even with QA_FORCE=1.
  if (/custom|prod/i.test(url)) {
    console.error("⛔ رد شد: این مسیر شبیه دیتابیس واقعی است (custom/prod)؛ seed فقط روی دیتابیس ایزوله مجاز است");
    process.exit(2);
  }
  const isolated = /qa|test|tmp/i.test(url);
  if (!url || (!isolated && process.env.QA_FORCE !== "1")) {
    console.error("⛔ رد شد: DATABASE_URL ایزوله نیست (باید شامل qa/test/tmp باشد یا QA_FORCE=1)");
    console.error("   نمونه: DATABASE_URL=file:/tmp/villasento-qa-marketing.db npm run qa:marketing:seed");
    process.exit(2);
  }
  const { db } = await import("../src/lib/db.ts");
  const summary = await seedQaData(db);
  console.log(`[QA-SEED] leads=${summary.leads} consents=${summary.consents} suppressions=${summary.suppressions} seededMessages=${summary.seededMessages} templates=${summary.templates}`);
  await db.$disconnect?.();
}
