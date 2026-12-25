/**
 * QA test dataset for the «بازاریابی و جذب سرنخ» (Smart Lead CRM) module —
 * deterministic, idempotent, fully isolated, DEMO-only.
 *
 * SAFETY CONTRACTS (all verified by scripts/test-qa-marketing.mjs):
 *  1. Refuses to run against anything but a dedicated QA SQLite file
 *     (DATABASE_URL must be file: + a path containing "qa").
 *  2. Every row carries the machine marker QA_TEST_MARKER_20261225
 *     (adminNotes/sourceRef/detail/evidence/key/id) so cleanup can remove
 *     exactly this dataset and nothing else.
 *  3. Phone numbers are fictional but operator-valid: +989900000NN —
 *     never a real person's number.
 *  4. No provider credentials are read or required; the dataset contains
 *     no real campaign dispatch — messages are seeded/processed in DEMO
 *     mode only (realSendEnabled=false).
 *
 * Deterministic eligibility matrix for the default campaign
 * (channels=[SMS], no audience filter, frequencyCapPerDay=1):
 *   A  ×10  QUALIFIED/CONTACT_APPROVED + GRANTED  → ELIGIBLE
 *   B  ×5   QUALIFIED + consent UNKNOWN           → outside audience (no consent)
 *   C  ×3   revoked consent (UNSUBSCRIBED + suppression) → outside audience
 *   D  ×2   QUALIFIED + GRANTED + suppression(ADMIN)     → SUPPRESSED
 *   E  ×2   QUALIFIED + GRANTED + SENT message today     → FREQUENCY_CAP
 *   F  ×1   QUALIFIED + GRANTED + already QUEUED in campaign → ELIGIBLE (kept)
 *   G  ×2   BLOCKED                                       → outside audience
 *   H  ×1   UNSUBSCRIBED (no suppression)                 → outside audience
 *   I  ×3   NEW / PENDING_REVIEW / CONSENT_REQUIRED       → outside audience
 *   J  ×1   MESSAGE_SENT + SENT message today             → FREQUENCY_CAP
 * audience = A(10)+D(2)+E(2)+F(1)+J(1) = 16
 * preview eligible = 11 (A10 + F1), resolve writes 10 fresh + keeps F.
 */

export const QA_MARKER = "QA_TEST_MARKER_20261225";
export const QA_TPL_KEY_PREFIX = "qa-test-";
export const QA_CAMPAIGN_PREFIX = "کمپین QA_TEST";

/** Fictional, operator-valid Iranian mobile numbers (+98 990 …). */
export function qaPhone(n) {
  return "+989900000" + String(n).padStart(2, "0");
}

/** Same masking rule as src/lib/marketing/phone.ts (dependency-free copy). */
export function qaMask(e164) {
  const local = e164.startsWith("+98") ? "0" + e164.slice(3) : e164;
  return local.length === 11 ? `${local.slice(0, 4)}*****${local.slice(-3)}` : "****";
}

const CITIES = { mashhad: "مشهد", shahnameh: "شاهنامه", sento: "جاده سنتو", razaviyeh: "رضویه", chaharfasl: "چهارفصل" };

const FIRST = ["علی", "مریم", "حسین", "زهرا", "رضا", "فاطمه", "مهدی", "سارا", "امیر", "نگار",
  "سعید", "لیلا", "حامد", "شیما", "کاوه", "پریسا", "یاسر", "مینا", "بهرام", "شیرین",
  "فرهاد", "الهام", "مسعود", "رعنا", "کامران", "سمانه", "داریوش", "ستاره", "پیام", "نیلوفر"];
const LAST = ["رضایی", "کاظمی", "مقیمی", "شریفی", "احمدی", "کریمی", "حسینی", "موسوی", "صادقی", "نوروزی",
  "قاسمی", "لکزایی", "طاهری", "ابراهیمی", "جهانی", "سلطانی", "نجفی", "فرهادی", "امینی", "بهرامی",
  "یزدانی", "خواجه", "میرزایی", "دهقان", "وحیدی", "پارسا", "زارع", "سیف", "ترابی", "رحیمی"];

const CATEGORIES = [
  "مالک باغ‌ویلا", "مالک ویلای اجاره‌ای", "مالک ویلای فروشی", "مشاور املاک",
  "متقاضی اجاره روزانه", "متقاضی خرید ویلا", "متقاضی زمین",
];
const PROPERTY_TYPES = ["باغ ویلا", "ویلا", "زمین", "آپارتمان ویلایی"];

/**
 * The 30 deterministic QA leads. group letters match the matrix above.
 * status/consentStatus/notes are the SEED inputs — all rows get the marker
 * in adminNotes + sourceRef.
 */
export function buildQaLeadSpecs() {
  const specs = [];
  let n = 0;
  const add = (group, overrides) => {
    n += 1;
    const i = n - 1;
    specs.push({
      id: `qa-lead-${String(n).padStart(2, "0")}`,
      phoneE164: qaPhone(n),
      fullName: `${FIRST[i]} ${LAST[i]}`,
      group,
      city: overrides.city ?? CITIES.mashhad,
      province: "خراسان رضوی",
      propertyType: overrides.propertyType ?? PROPERTY_TYPES[i % PROPERTY_TYPES.length],
      propertyLocation: overrides.city ?? CITIES.mashhad,
      category: CATEGORIES[i % CATEGORIES.length],
      source: overrides.source ?? "WEBSITE_FORM",
      status: overrides.status ?? "QUALIFIED",
      consentStatus: overrides.consentStatus ?? "GRANTED",
      consentSource: overrides.consentSource ?? null,
      listingUrl: null,
      notes: overrides.notes ?? null,
    });
  };

  // A ×10 — valid consent, addressable lanes (6 QUALIFIED + 4 CONTACT_APPROVED)
  const sourcesA = ["WEBSITE_FORM", "OWNER_REGISTRATION", "SUBSCRIPTION_FORM", "API_INTEGRATION", "OPPORTUNITY_REVIEW", "MANUAL", "WEBSITE_FORM", "OWNER_REGISTRATION", "SUBSCRIPTION_FORM", "WEBSITE_FORM"];
  for (let k = 0; k < 10; k++) {
    const city = k >= 7 ? CITIES.chaharfasl : k >= 5 ? CITIES.razaviyeh : CITIES.mashhad;
    add("A", { status: k < 6 ? "QUALIFIED" : "CONTACT_APPROVED", source: sourcesA[k], city });
  }
  // B ×5 — no consent at all
  for (let k = 0; k < 5; k++) add("B", { consentStatus: "UNKNOWN", status: "QUALIFIED", city: k >= 3 ? CITIES.sento : CITIES.mashhad });
  // C ×3 — consent granted then revoked (suppression UNSUBSCRIBED)
  for (let k = 0; k < 3; k++) add("C", { consentStatus: "REVOKED", status: "UNSUBSCRIBED", consentSource: "MANUAL_ADMIN", city: k === 0 ? CITIES.sento : CITIES.mashhad });
  // D ×2 — eligible-looking but globally suppressed (ADMIN)
  for (let k = 0; k < 2; k++) add("D", { city: CITIES.shahnameh });
  // E ×2 — frequency cap (SENT message today)
  for (let k = 0; k < 2; k++) add("E", { city: k === 0 ? CITIES.mashhad : CITIES.sento });
  // F ×1 — already queued inside the general campaign
  add("F", { city: CITIES.mashhad });
  // G ×2 — blocked
  for (let k = 0; k < 2; k++) add("G", { status: "BLOCKED", city: CITIES.shahnameh });
  // H ×1 — unsubscribed status without suppression row
  add("H", { status: "UNSUBSCRIBED" });
  // I ×3 — unsupported marketing lanes
  add("I", { status: "NEW", consentStatus: "UNKNOWN" });
  add("I", { status: "PENDING_REVIEW" });
  add("I", { status: "CONSENT_REQUIRED", consentStatus: "UNKNOWN" });
  // J ×1 — messaged today (MESSAGE_SENT lane + SENT message)
  add("J", { city: CITIES.sento });
  return specs; // length 30
}

/** QA templates — five realistic Persian marketing templates (section 9). */
export function buildQaTemplates() {
  const footer = "\n\n—\nاگر تمایل به دریافت پیام‌های ویلاسنتو ندارید، لغو اشتراک: {{unsubscribeUrl}}";
  return [
    { id: "qa-tpl-01", key: "qa-test-owner-garden", name: "معرفی ویلاسنتو به مالک باغ‌ویلا (QA)", body: "سلام {{firstName}} عزیز 🌹\n\nویلاسنتو پلتفرم تخصصی باغ‌ویلاها در مشهد است؛ می‌توانید باغ‌ویلای خود در {{city}} را رایگان آگهی کنید.\n\n🌐 {{websiteUrl}}" },
    { id: "qa-tpl-02", key: "qa-test-free-listing", name: "دعوت به ثبت رایگان آگهی (QA)", body: "{{firstName}} عزیز، ثبت آگهی ویلا در ویلاسنتو کاملاً رایگان است.\nعکس، ویدیو و موقعیت {{propertyType}} خود را در چند دقیقه منتشر کنید.\n\n🌐 {{websiteUrl}}" },
    { id: "qa-tpl-03", key: "qa-test-rental-owner", name: "معرفی خدمات به مالک ویلای اجاره‌ای (QA)", body: "سلام {{firstName}}\n\nاگر {{propertyType}} در {{city}} اجاره می‌دهید، ویلاسنتو رزرو آنلاین و تقویم شمسی دارد.\n\n🌐 {{websiteUrl}}" },
    { id: "qa-tpl-04", key: "qa-test-applicant-followup", name: "پیگیری متقاضی (QA)", body: "{{firstName}} عزیز، فرصت‌های جدید {{propertyType}} در {{city}} را هر روز در ویلاسنتو ببینید.\n\n🌐 {{websiteUrl}}" },
    { id: "qa-tpl-05", key: "qa-test-after-listing", name: "پیام پیگیری پس از ثبت آگهی (QA)", body: "{{firstName}} عزیز، آگهی شما در ویلاسنتو منتشر شد 🎉\nبرای بازدید بیشتر، عکس‌های باکیفیت اضافه کنید.\n\n🌐 {{websiteUrl}}" },
  ].map((t) => ({ ...t, footer }));
}

/** Six QA campaigns covering the filter/lifecycle matrix (section 7–8). */
export function buildQaCampaigns() {
  return [
    { id: "qa-campaign-general", name: `${QA_CAMPAIGN_PREFIX} عمومی — همه مناطق`, channels: ["SMS"], filter: {}, status: "DRAFT", templateKey: "qa-test-owner-garden", scheduledAt: null },
    { id: "qa-campaign-shahnameh", name: `${QA_CAMPAIGN_PREFIX} شاهنامه — همه مستثنا`, channels: ["SMS"], filter: { city: CITIES.shahnameh }, status: "DRAFT", templateKey: "qa-test-free-listing", scheduledAt: null },
    { id: "qa-campaign-chaharfasl", name: `${QA_CAMPAIGN_PREFIX} چهارفصل — کاملاً واجد`, channels: ["SMS"], filter: { city: CITIES.chaharfasl }, status: "DRAFT", templateKey: "qa-test-rental-owner", scheduledAt: null },
    { id: "qa-campaign-razaviyeh", name: `${QA_CAMPAIGN_PREFIX} رضویه — سناریوی لغو رضایت`, channels: ["SMS"], filter: { city: CITIES.razaviyeh }, status: "DRAFT", templateKey: "qa-test-applicant-followup", scheduledAt: null },
    { id: "qa-campaign-telegram", name: `${QA_CAMPAIGN_PREFIX} تلگرام`, channels: ["TELEGRAM"], filter: {}, status: "SCHEDULED", templateKey: "qa-test-after-listing", scheduledAt: futureIso(7) },
    { id: "qa-campaign-empty", name: `${QA_CAMPAIGN_PREFIX} مخاطب خالی`, channels: ["SMS"], filter: { city: "شهری-که-سرنخی-ندارد" }, status: "DRAFT", templateKey: "qa-test-owner-garden", scheduledAt: null },
  ];
}

function futureIso(days) {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

/** Consent rows are append-only; idempotency via marker-bearing evidence. */
function consentData(leadId, granted, source, evidence) {
  return {
    leadId,
    granted,
    source,
    channel: "ALL",
    textVersion: "2026-12-24",
    evidence: JSON.stringify({ [QA_MARKER]: true, ...evidence }),
    actorType: "SYSTEM",
  };
}

const HISTORY_TYPE = {
  CREATED: "CREATED", CONSENT_GRANTED: "CONSENT_GRANTED", UNSUBSCRIBED: "UNSUBSCRIBED",
};

/**
 * Seeds the full QA dataset. Idempotent: safe to run repeatedly; re-runs
 * converge to the same state without duplicating ledger rows.
 */
export async function seedQaMarketingDataset(db, log = () => {}) {
  const specs = buildQaLeadSpecs();
  const templates = buildQaTemplates();
  const campaigns = buildQaCampaigns();
  const now = new Date();

  // ── QA admin user (for dashboard UI testing; DEMO-only environment) ──
  const bcrypt = (await import("bcryptjs")).default;
  const passwordHash = bcrypt.hashSync("QaTest!20261225", 10);
  await db.user.upsert({
    where: { id: "qa-user-admin" },
    create: { id: "qa-user-admin", phone: "09900000000", fullName: `مدیر آزمون ${QA_MARKER}`, role: "SUPER_ADMIN", passwordHash, mustChangePassword: false },
    update: { role: "SUPER_ADMIN", fullName: `مدیر آزمون ${QA_MARKER}` },
  });
  log("user: qa-user-admin (SUPER_ADMIN)");

  // ── Templates ──
  for (const t of templates) {
    await db.marketingTemplate.upsert({
      where: { key: t.key },
      create: { id: t.id, key: t.key, name: t.name, body: t.body, unsubscribeFooter: t.footer, placeholders: JSON.stringify(["firstName", "city", "propertyType", "websiteUrl", "unsubscribeUrl"]), channel: "ALL", enabled: true, createdById: "qa-user-admin" },
      update: { name: t.name, body: t.body, unsubscribeFooter: t.footer, enabled: true },
    });
  }
  log(`templates: ${templates.length}`);

  // ── Leads + consent ledger + history ──
  const byId = new Map();
  for (const s of specs) {
    const adminNotes = `${QA_MARKER} گروه=${s.group} شهر=${s.city}${s.notes ? " " + s.notes : ""}`;
    const lead = await db.marketingLead.upsert({
      where: { id: s.id },
      create: {
        id: s.id, phoneE164: s.phoneE164, fullName: s.fullName, city: s.city,
        province: s.province, propertyType: s.propertyType, propertyLocation: s.propertyLocation,
        category: s.category, listingUrl: s.listingUrl,
        source: s.source, sourceRef: `${QA_MARKER}:${s.source}`, status: s.status,
        consentStatus: s.consentStatus, consentSource: s.consentSource,
        adminNotes, createdById: "qa-user-admin", lastInteractionAt: now,
      },
      update: {
        fullName: s.fullName, city: s.city, propertyType: s.propertyType, category: s.category,
        source: s.source, status: s.status, consentStatus: s.consentStatus,
        consentSource: s.consentSource, adminNotes,
      },
    });
    byId.set(s.id, lead);

    // Consent ledger (skip when this seed's marked rows already exist).
    const existingConsents = await db.marketingConsent.count({ where: { leadId: s.id, evidence: { contains: QA_MARKER } } });
    if (existingConsents === 0) {
      if (s.group === "C") {
        await db.marketingConsent.create({ data: consentData(s.id, true, "OPTIN_FORM", { step: "initial-grant" }) });
        await db.marketingConsent.create({ data: consentData(s.id, false, "UNSUBSCRIBE_LINK", { step: "revoke" }) });
      } else if (s.consentStatus === "GRANTED") {
        await db.marketingConsent.create({ data: consentData(s.id, true, s.source === "OWNER_REGISTRATION" ? "MANUAL_ADMIN" : "OPTIN_FORM", { step: "initial-grant" }) });
      }
    }

    const existingHistory = await db.leadHistoryEvent.count({ where: { leadId: s.id, detail: { contains: QA_MARKER } } });
    if (existingHistory === 0) {
      await db.leadHistoryEvent.create({ data: { leadId: s.id, type: HISTORY_TYPE.CREATED, detail: JSON.stringify({ [QA_MARKER]: true, source: s.source }) } });
      if (s.group === "C" || s.consentStatus === "GRANTED") {
        await db.leadHistoryEvent.create({ data: { leadId: s.id, type: HISTORY_TYPE.CONSENT_GRANTED, detail: JSON.stringify({ [QA_MARKER]: true }) } });
      }
      if (s.group === "C" || s.status === "UNSUBSCRIBED") {
        await db.leadHistoryEvent.create({ data: { leadId: s.id, type: HISTORY_TYPE.UNSUBSCRIBED, detail: JSON.stringify({ [QA_MARKER]: true }) } });
      }
    }
  }
  log(`leads: ${specs.length}`);

  // ── Suppression rows (C → UNSUBSCRIBED, D → ADMIN) ──
  for (const s of specs.filter((x) => x.group === "C")) {
    await db.messageSuppression.upsert({
      where: { phoneE164: s.phoneE164 },
      create: { phoneE164: s.phoneE164, leadId: s.id, reason: "UNSUBSCRIBED", channel: "ALL", source: "UNSUBSCRIBE_LINK", detail: JSON.stringify({ [QA_MARKER]: true }) },
      update: { reason: "UNSUBSCRIBED", leadId: s.id, detail: JSON.stringify({ [QA_MARKER]: true }) },
    });
  }
  for (const s of specs.filter((x) => x.group === "D")) {
    await db.messageSuppression.upsert({
      where: { phoneE164: s.phoneE164 },
      create: { phoneE164: s.phoneE164, leadId: s.id, reason: "ADMIN", channel: "ALL", source: "ADMIN", detail: JSON.stringify({ [QA_MARKER]: true }) },
      update: { reason: "ADMIN", leadId: s.id, detail: JSON.stringify({ [QA_MARKER]: true }) },
    });
  }
  log("suppressions: 5 (C×3 UNSUBSCRIBED, D×2 ADMIN)");

  // ── Frequency-cap messages (E×2 + J×1): SENT today, provider DEMO ──
  for (const s of specs.filter((x) => x.group === "E" || x.group === "J")) {
    const dedupeKey = `qa-freqcap:${s.id}`;
    await db.outboundMessage.upsert({
      where: { dedupeKey },
      create: {
        campaignId: null, leadId: s.id, channel: "SMS", provider: "DEMO",
        toMask: qaMask(s.phoneE164),
        bodySnapshot: `${QA_MARKER} پیام پیشین برای آزمون سقف فراوانی`,
        status: "SENT", providerStatus: "DEMO_SIMULATION",
        sentAt: now, deliveredAt: null, dedupeKey, attempts: 1,
      },
      update: { status: "SENT", sentAt: now, provider: "DEMO", providerStatus: "DEMO_SIMULATION" },
    });
  }
  log("frequency-cap messages: 3 (DEMO, SENT today)");

  // ── Campaigns ──
  for (const c of campaigns) {
    const template = templates.find((t) => t.key === c.templateKey);
    await db.marketingCampaign.upsert({
      where: { id: c.id },
      create: {
        id: c.id, name: c.name, templateId: template.id,
        channels: JSON.stringify(c.channels), audienceFilter: JSON.stringify({ consentOnly: true, ...c.filter }),
        status: c.status, scheduledAt: c.scheduledAt ? new Date(c.scheduledAt) : null,
        ratePerMinute: 60, frequencyCapPerDay: 1, quietHoursEnabled: true,
        createdById: "qa-user-admin",
      },
      update: { name: c.name, status: c.status, audienceFilter: JSON.stringify({ consentOnly: true, ...c.filter }) },
    });
  }
  log(`campaigns: ${campaigns.length}`);

  // ── F lead: already queued inside the general campaign ──
  const fLead = specs.find((s) => s.group === "F");
  const generalTemplate = templates.find((t) => t.key === "qa-test-owner-garden");
  const recKey = `mc:qa-campaign-general:${fLead.id}`;
  const recipient = await db.campaignRecipient.upsert({
    where: { dedupeKey: recKey },
    create: { campaignId: "qa-campaign-general", leadId: fLead.id, status: "QUEUED", queuedAt: now, dedupeKey: recKey },
    update: { status: "QUEUED", queuedAt: now },
  });
  await db.outboundMessage.upsert({
    where: { dedupeKey: `om:qa-campaign-general:${fLead.id}` },
    create: {
      campaignId: "qa-campaign-general", recipientId: recipient.id, leadId: fLead.id,
      channel: "SMS", provider: "UNCONFIGURED", toMask: qaMask(fLead.phoneE164),
      bodySnapshot: "", templateId: generalTemplate.id, status: "QUEUED",
      nextAttemptAt: now, dedupeKey: `om:qa-campaign-general:${fLead.id}`,
    },
    update: { status: "QUEUED" },
  });
  log("pre-queued recipient: F in qa-campaign-general");

  return { specs, templates, campaigns, byId };
}

/**
 * Removes ONLY rows created by this QA dataset. Leads cascade-delete their
 * consents/history/recipients/messages; campaigns are matched by id prefix;
 * suppressions by the QA phone range; templates by the qa-test- key prefix.
 */
export async function cleanupQaMarketingData(db, log = () => {}) {
  const specs = buildQaLeadSpecs();
  const phones = specs.map((s) => s.phoneE164);
  const leadIds = specs.map((s) => s.id);

  // Orphan-safe order: messages/campaign artifacts first, then leads (cascade).
  const msgs = await db.outboundMessage.deleteMany({ where: { OR: [{ leadId: { in: leadIds } }, { dedupeKey: { startsWith: "qa-freqcap:" } }] } });
  const recs = await db.campaignRecipient.deleteMany({ where: { leadId: { in: leadIds } } });
  const campaigns = await db.marketingCampaign.deleteMany({ where: { id: { startsWith: "qa-campaign-" } } });
  const suppressions = await db.messageSuppression.deleteMany({ where: { phoneE164: { in: phones } } });
  const consents = await db.marketingConsent.deleteMany({ where: { leadId: { in: leadIds } } });
  const history = await db.leadHistoryEvent.deleteMany({ where: { leadId: { in: leadIds } } });
  const leads = await db.marketingLead.deleteMany({ where: { id: { in: leadIds } } });
  const templates = await db.marketingTemplate.deleteMany({ where: { key: { startsWith: QA_TPL_KEY_PREFIX } } });
  const user = await db.user.deleteMany({ where: { id: "qa-user-admin" } });
  const settings = await db.systemSetting.deleteMany({ where: { key: { startsWith: "marketing." }, value: { contains: QA_MARKER } } });

  log(`cleanup: leads=${leads.count} consents=${consents.count} history=${history.count} suppressions=${suppressions.count} campaigns=${campaigns.count} recipients=${recs.count} messages=${msgs.count} templates=${templates.count} user=${user.count} settings=${settings.count}`);
  return { leads: leads.count, campaigns: campaigns.count };
}
