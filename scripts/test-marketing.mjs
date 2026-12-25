/**
 * Smart Lead CRM & Marketing Automation regression suite (pure node).
 *
 * Verifies the security/consent contracts that must NEVER regress:
 *
 *  Part 1 — Pure contract tests (dependency-free modules):
 *    1. Iranian mobile normalization/validation (Persian digits, +98, masking)
 *    2. Template rendering (placeholder whitelist, unknown keys untouched,
 *       unsubscribe token determinism + constant-time verification)
 *    3. Opportunity classifier (6 research categories), Divar URL guard,
 *       metadata sanitizer strips phone-like values (anti-harvesting)
 *    4. Quiet-hour window logic (Asia/Tehran, wrap-midnight)
 *
 *  Part 2 — Source-level wiring checks:
 *    5. Prisma models + UNIQUE dedupe keys, consent/suppression gates,
 *       instrumentation registration, admin facade role checks, env docs
 *
 *  Part 3 — DB-backed flow tests (isolated temp SQLite, mocked providers —
 *           no real message is ever sent; DEMO simulation only):
 *    6. RBAC (CUSTOMER/AGENT/ADMIN/SUPER_ADMIN gates)
 *    7. Lead creation, normalization, duplicate detection (UNIQUE phone)
 *    8. CSV import: validation, in-file + existing duplicates, documented
 *       consent enforcement (undocumented → CONSENT_REQUIRED, never queued)
 *    9. Consent ledger: grant/revoke projections, suppression list,
 *       hasValidConsent gate, SUPER-ADMIN-only suppression removal
 *   10. Campaign flow: eligibility (no-consent/suppressed/blocked excluded),
 *       idempotent recipient resolution + queue build (UNIQUE dedupeKey),
 *       explicit SUPER_ADMIN approval gate, DEMO send, auto-complete
 *   11. Queue safety: consent revoked AFTER queue build → SKIPPED, never sent;
 *       unconfigured provider → SKIPPED (never faked as sent); frequency cap
 *
 * Run: npm run test:marketing
 */
import assert from "node:assert/strict";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

// Bundled by esbuild (see test:marketing in package.json); CWD = repo root.
const read = (p) => fsSync.readFileSync(path.join(process.cwd(), p.replace(/^\//, "")), "utf8");

// ── DB ISOLATION FIRST ─────────────────────────────────────────
// The bundled Prisma singleton (src/lib/db.ts, pulled in transitively by
// src/lib/marketing/config.ts during the Part-1 imports below) resolves
// DATABASE_URL when it is constructed. This MUST point at a throwaway temp
// file before ANY import runs — otherwise the suite would connect to
// whatever ambient DATABASE_URL the calling shell happens to export
// (e.g. a developer's real database), writing test fixtures into real data.
// Absolute forward-slash path: Prisma's SQLite engine cannot open a bare
// relative file: URL.
const tmpDb = path.join(os.tmpdir(), `villasento-mkt-test-${process.pid}-${Date.now()}.db`).split(path.sep).join("/");
process.env.DATABASE_URL = "file:" + tmpDb;

const results = [];
let failed = 0;
function check(name, cond, extra = "") {
  const ok = !!cond;
  if (!ok) failed++;
  results.push({ name, ok, extra });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || !extra ? "" : " — " + extra}`);
}

// ── 1) Pure contract tests ─────────────────────────────────────
const C = await import("../src/lib/marketing/constants.ts");
const phone = await import("../src/lib/marketing/phone.ts");
const render = await import("../src/lib/marketing/render.ts");

check("lead status catalog has 11 statuses", C.LEAD_STATUSES.length === 11, String(C.LEAD_STATUSES.length));
check("lead status validator", C.isLeadStatus("QUALIFIED") && !C.isLeadStatus("HACKED"));
check("source catalog has 7 consent-aware sources", C.LEAD_SOURCES.length === 7);
check("channel catalog", C.isMessageChannel("SMS") && C.isMessageChannel("BALE") && !C.isMessageChannel("FAX"));
check("template placeholders whitelist has 4 keys", C.TEMPLATE_PLACEHOLDERS.length === 4);
check("6 Divar research categories", C.MARKETING_OPPORTUNITY_CATEGORIES.length === 6);
check("default template body is the exact business message",
  C.DEFAULT_TEMPLATE_BODY.includes("در ویلاسنتو می‌تونید آگهی ویلاهاتون رو کاملاً رایگان ثبت کنید") &&
  C.DEFAULT_TEMPLATE_BODY.includes("https://www.vilasento.ir"));

check("phone: plain local normalizes", phone.normalizeIranianMobile("09123456789") === "+989123456789");
check("phone: with spaces/dashes", phone.normalizeIranianMobile("0912 345 6789") === "+989123456789");
check("phone: +98 form", phone.normalizeIranianMobile("+989121234567") === "+989121234567");
check("phone: 0098 form", phone.normalizeIranianMobile("00989301234567") === "+989301234567");
check("phone: 98-prefix 12-digit", phone.normalizeIranianMobile("989121234567") === "+989121234567");
check("phone: bare 10-digit", phone.normalizeIranianMobile("9121234567") === "+989121234567");
check("phone: Persian digits", phone.normalizeIranianMobile("۰۹۳۵۱۲۳۴۵۶۷") === "+989351234567");
check("phone: invalid (landline 021)", phone.normalizeIranianMobile("02112345678") === null);
check("phone: invalid (short)", phone.normalizeIranianMobile("0912345") === null);
check("phone: invalid (letter)", phone.normalizeIranianMobile("091234567ab") === null);
check("phone: gateway format", phone.toGatewayFormat("+989123456789") === "989123456789");
check("phone: local format", phone.toLocalFormat("+989123456789") === "09123456789");
check("phone: mask hides middle digits", phone.maskPhone("+989123456789") === "0912*****789");

const rendered = render.renderTemplate("سلام {{firstName}} عزیز در {{city}}", { firstName: "علی", city: "مشهد" });
check("template renders whitelisted vars", rendered === "سلام علی عزیز در مشهد", rendered);
check("template unknown vars untouched", render.renderTemplate("{{hacker}} {{firstName}}", { firstName: "A" }) === "{{hacker}} A");
check("template strips angle brackets", render.renderTemplate("{{firstName}}", { firstName: "<b>X</b>" }) === "bX/b");
const body = render.buildMessageBody(C.DEFAULT_TEMPLATE_BODY, C.DEFAULT_TEMPLATE_FOOTER,
  { websiteUrl: "https://www.vilasento.ir", unsubscribeUrl: "https://www.vilasento.ir/marketing/unsubscribe?t=abc" }, "SMS");
check("message body includes template + unsubscribe footer", body.includes("رایگان ثبت کنید") && body.includes("/marketing/unsubscribe?t=abc"));
check("SMS body capped at 480", render.buildMessageBody("x".repeat(600), "", {}, "SMS").length === 480);
const longSmsBody = render.buildMessageBody("متن دعوت به همکاری بسیار طولانی برای تست لغو اشتراک. ".repeat(25),
  C.DEFAULT_TEMPLATE_FOOTER, { unsubscribeUrl: "https://www.vilasento.ir/marketing/unsubscribe?t=xyz" }, "SMS");
check("SMS body always keeps the unsubscribe footer (compliance)",
  longSmsBody.length <= 480 && longSmsBody.includes("/marketing/unsubscribe?t=xyz"),
  `len=${longSmsBody.length} hasFooter=${longSmsBody.includes("/marketing/unsubscribe?t=xyz")}`);
const tok1 = render.unsubscribeToken("+989123456789", "s1");
check("unsubscribe token deterministic", tok1 === render.unsubscribeToken("+989123456789", "s1"));
check("unsubscribe token differs by secret/phone", tok1 !== render.unsubscribeToken("+989123456789", "s2") && tok1 !== render.unsubscribeToken("+989987654321", "s1"));
check("unsubscribe token uses a 43-character HMAC-SHA256 digest", tok1.length === 43, String(tok1.length));
check("unsubscribe token verifies", render.verifyUnsubscribeToken("+989123456789", "s1", tok1));
check("legacy 14-character unsubscribe links remain valid", render.verifyUnsubscribeToken("+989123456789", "s1", "0hjkznl0zeew4d"));
check("legacy unsubscribe token rejects a different secret", !render.verifyUnsubscribeToken("+989123456789", "s2", "0hjkznl0zeew4d"));
check("unsubscribe token rejects forgery", !render.verifyUnsubscribeToken("+989123456789", "s1", tok1.slice(0, 13) + "x"));

const cls = C.classifyOpportunity("اجاره روزانه باغ ویلا لوکس در طرقبه مشهد");
check("opportunity classified", !!cls && C.MARKETING_OPPORTUNITY_CATEGORIES.includes(cls.category), JSON.stringify(cls));
check("opportunity classifier rejects unrelated text", C.classifyOpportunity("فروش خودرو پیکان") === null);
check("Divar URL guard accepts official /v/ listing", C.isDivarListingUrl("https://divar.ir/v/گوشی-سامسونگ/abc123"));
check("Divar URL guard rejects non-listing paths", !C.isDivarListingUrl("https://divar.ir/s/tehran"));
check("Divar URL guard rejects foreign hosts", !C.isDivarListingUrl("https://evil.example/v/x") && !C.isDivarListingUrl("https://divar.ir.evil.com/v/x"));
check("Divar URL guard rejects http", !C.isDivarListingUrl("http://divar.ir/v/x"));
const sanitized = C.sanitizeOpportunityMeta({ areaName: "طرقبه", note: "تماس با 09123456789", hacker: "x", rooms: "2" });
check("meta sanitizer keeps whitelisted safe fields", sanitized.areaName === "طرقبه" && sanitized.rooms === "2");
check("meta sanitizer drops phone-like values", !("note" in sanitized));
check("meta sanitizer drops unknown keys", !("hacker" in sanitized));

// quiet hours (pure, fixed dates)
const { isQuietHour } = await import("../src/lib/marketing/config.ts");
check("quiet hours: 14:00 Tehran outside 21-9",
  isQuietHour(new Date("2026-12-24T10:30:00Z"), 21, 9) === false); // 14:00 Tehran
check("quiet hours: 05:00 Tehran inside 21-9",
  isQuietHour(new Date("2026-12-24T01:30:00Z"), 21, 9) === true); // 05:00 Tehran
check("quiet hours: wrap midnight 22-6 (23:30 Tehran quiet)",
  isQuietHour(new Date("2026-12-24T20:00:00Z"), 22, 6) === true);
check("quiet hours: wrap midnight (08:00 Tehran not quiet)",
  isQuietHour(new Date("2026-12-24T04:30:00Z"), 22, 6) === false);
check("quiet hours: degenerate window (start==end) never quiet",
  isQuietHour(new Date("2026-12-24T10:30:00Z"), 9, 9) === false);
check("automation quiet defaults are 21:00–09:00 Tehran",
  /quietStartHour: "21"[\s\S]*quietEndHour: "9"/.test(await read("/src/lib/marketing/constants.ts")));

// ── 2) Source-level wiring checks ──────────────────────────────
const schema = await read("/prisma/schema.prisma");
for (const model of ["MarketingLead", "MarketingConsent", "LeadHistoryEvent", "MarketingTemplate",
  "MarketingCampaign", "CampaignRecipient", "OutboundMessage", "MessageSuppression", "LeadOpportunity"]) {
  check(`schema has model ${model}`, schema.includes(`model ${model}`));
}
check("CampaignRecipient dedupeKey is UNIQUE", /model CampaignRecipient \{[\s\S]*?dedupeKey\s+String\s+@unique/.test(schema));
check("OutboundMessage dedupeKey is UNIQUE (idempotency)", /model OutboundMessage \{[\s\S]*?dedupeKey\s+String\s+@unique/.test(schema));
check("MessageSuppression phoneE164 is UNIQUE", /model MessageSuppression \{[\s\S]*?phoneE164\s+String\s+@unique/.test(schema));
check("MarketingLead phoneE164 is UNIQUE (structural duplicate detection)", /model MarketingLead \{[\s\S]*?phoneE164\s+String\s+@unique/.test(schema));
check("LeadOpportunity has NO phone column (anti-harvesting by design)", (() => {
  const m = schema.match(/model LeadOpportunity \{[\s\S]*?\n\}/);
  return !!m && !/phone/i.test(m[0]);
})());
check("LeadOpportunity unique (platform, url)", /@@unique\(\[sourcePlatform, externalUrl\]\)/.test(schema));

const queueSrc = await read("/src/server/marketing/queue.ts");
check("dedicated marketing page hydrates session with fetchMe", /fetchMe\(\)/.test(await read("/src/views/marketing/MarketingShell.tsx")));
check("unsubscribe tokens use HMAC-SHA256", (await read("/src/lib/marketing/render.ts")).includes("createHmac(\"sha256\""));
check("queue fails closed without a strong unsubscribe secret", queueSrc.includes("UNSUBSCRIBE_SECRET_NOT_CONFIGURED"));
check("queue re-checks consent immediately before send", queueSrc.includes("hasValidConsent"));
check("queue marks unconfigured provider as SKIPPED (never fake-sent)", queueSrc.includes("PROVIDER_UNCONFIGURED"));
check("queue uses exponential backoff", queueSrc.includes("Math.pow(2, attempts)"));
check("queue enforces per-campaign rate limit", queueSrc.includes("ratePerMinute"));
check("queue checks Tehran quiet hours", queueSrc.includes("isQuietHour"));
check("queue atomic claim prevents double dispatch", queueSrc.includes("updateMany") && queueSrc.includes("status: \"QUEUED\""));

const campaignsSrc = await read("/src/server/marketing/campaigns.ts");
check("audience defaults to GRANTED consent only", campaignsSrc.includes("consentStatus: \"GRANTED\""));
check("consentOnly cannot be disabled", campaignsSrc.includes("consentOnly cannot be disabled") || campaignsSrc.includes("consent is mandatory"));
check("approval requires SUPER_ADMIN (facade)", (await read("/src/server/services/marketing.ts")).includes("requireSuperAdmin"));
const facadeSrc = await read("/src/server/services/marketing.ts");
check("facade checks admin role on read surface", facadeSrc.includes("requireAdmin"));
check("full-phone export is SUPER_ADMIN-only", facadeSrc.includes("if (includeFullPhones) requireSuperAdmin(user)"));

const instr = await read("/src/instrumentation.ts");
check("instrumentation registers marketing queue", instr.includes("registerMarketingQueue"));
const schedSrc = await read("/src/server/marketing/scheduler.ts");
check("scheduler skips build phase + dev unless explicitly allowed", schedSrc.includes("phase-production-build") && schedSrc.includes("MARKETING_QUEUE_ALLOW_DEV"));
check("scheduler disabled flag supported", schedSrc.includes("MARKETING_QUEUE_DISABLED"));
const suiteSrc = await read("/scripts/test-marketing.mjs");
check("marketing suite pins isolated DATABASE_URL before its first import",
  suiteSrc.indexOf("DB ISOLATION FIRST") >= 0 && suiteSrc.indexOf("DB ISOLATION FIRST") < suiteSrc.indexOf("await import("));
const automationSrc = await read("/src/views/marketing/sections/Automation.tsx");
check("real-send switch can be disabled directly without the enable-confirmation dialog",
  automationSrc.includes('realSendEnabled: "false"'));

const envDoc = await read("/.env.example");
check("env docs: unsubscribe secret", envDoc.includes("MARKETING_UNSUBSCRIBE_SECRET"));
check("env docs: kavenegar SMS provider", envDoc.includes("KAVENEGAR_API_KEY"));
check("env docs: whatsapp cloud api", envDoc.includes("WHATSAPP_CLOUD_TOKEN"));
check("env docs: divar authorized flag", envDoc.includes("MARKETING_DIVAR_AUTHORIZED"));

const pkg = JSON.parse(await read("/package.json"));
check("package.json has test:marketing script", typeof pkg.scripts["test:marketing"] === "string");

const adminRouteSrc = await read("/src/app/api/admin/marketing/route.ts");
check("admin route rate-limits approval + import", adminRouteSrc.includes("mkt-approve:") && adminRouteSrc.includes("mkt-import:"));
check("public subscribe route requires consent flag", (await read("/src/app/api/marketing/subscribe/route.ts")).includes("CONSENT_REQUIRED"));
check("unsubscribe route verifies token", (await read("/src/app/api/marketing/unsubscribe/route.ts")).includes("verifyUnsubscribeToken"));
check("unsubscribe route accepts new HMAC and legacy 14-character tokens", (await read("/src/app/api/marketing/unsubscribe/route.ts")).includes("[a-z0-9]{14}|[A-Za-z0-9_-]{43}"));
check("Kavenegar real sends require explicit provider opt-in", (await read("/src/server/marketing/providers.ts")).includes("provider !== \"kavenegar\""));

// ── 3) DB-backed flow tests (isolated temp DB; DATABASE_URL was pinned
//        above before any import — see "DB ISOLATION FIRST") ─────────
delete process.env.KAVENEGAR_API_KEY;
delete process.env.KAVENEGAR_SENDER;
delete process.env.MARKETING_SMS_PROVIDER;
delete process.env.WHATSAPP_CLOUD_TOKEN;
process.env.MARKETING_UNSUBSCRIBE_SECRET = "test-marketing-secret-32-bytes-minimum";
execSync("npx prisma db push --skip-generate --accept-data-loss", {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: "file:" + tmpDb },
  stdio: "pipe",
});

const { db } = await import("../src/lib/db.ts");
const svc = await import("../src/server/services/marketing.ts");
const consentMod = await import("../src/server/marketing/consent.ts");
const settingsMod = await import("../src/server/settings.ts");
const leadsMod = await import("../src/server/marketing/leads.ts");

try {
  // Deterministic queue behavior: degenerate quiet window (never quiet) so
  // DB flow tests don't depend on the wall-clock Tehran hour.
  await settingsMod.setSetting("marketing.queue.quietStartHour", "0");
  await settingsMod.setSetting("marketing.queue.quietEndHour", "0");

  // A real or demo queue must not run without a configured signing secret:
  // every marketing message needs a working opt-out link.
  const queueMod = await import("../src/server/marketing/queue.ts");
  const savedUnsubscribeSecret = process.env.MARKETING_UNSUBSCRIBE_SECRET;
  delete process.env.MARKETING_UNSUBSCRIBE_SECRET;
  const noSecretTick = await queueMod.processQueue();
  check("queue fails closed when unsubscribe signing secret is missing",
    noSecretTick.reason === "UNSUBSCRIBE_SECRET_NOT_CONFIGURED", JSON.stringify(noSecretTick));
  process.env.MARKETING_UNSUBSCRIBE_SECRET = savedUnsubscribeSecret;

  const SUPER = { id: "u-super", role: "SUPER_ADMIN", phone: "09120000001", fullName: "Super" };
  const ADMIN = { id: "u-admin", role: "ADMIN", phone: "09120000002", fullName: "Admin" };
  const AGENT = { id: "u-agent", role: "AGENT", phone: "09120000003", fullName: "Agent" };
  const CUSTOMER = { id: "u-cust", role: "CUSTOMER", phone: "09120000004", fullName: "Cust" };

  // Real user rows so AuditLog FK (actorId → User) holds for actor-tagged audits.
  for (const u of [SUPER, ADMIN, AGENT, CUSTOMER]) {
    await db.user.upsert({
      where: { id: u.id },
      create: { id: u.id, phone: u.phone, fullName: u.fullName, role: u.role },
      update: {},
    });
  }

  // ── RBAC gates ──
  await assert.rejects(() => svc.listLeads(CUSTOMER, {}), /مدیران/, "customer blocked");
  check("RBAC: CUSTOMER blocked from marketing reads", true);
  await assert.rejects(() => svc.listLeads(AGENT, {}), /مدیران/, "agent blocked");
  check("RBAC: AGENT blocked from marketing reads", true);
  await assert.rejects(() => svc.approveCampaign(ADMIN, "nonexistent"), /مدیر ارشد/, "admin cannot approve");
  check("RBAC: ADMIN cannot approve real sends (SUPER_ADMIN only)", true);
  await assert.rejects(() => svc.runQueueTick(ADMIN), /مدیر ارشد/, "admin cannot tick queue");
  check("RBAC: ADMIN cannot run queue tick", true);
  await assert.rejects(() => svc.updateAutomationSettings(ADMIN, { realSendEnabled: "true" }), /مدیر ارشد/, "admin cannot flip real-send");
  check("RBAC: ADMIN cannot flip the real-send master switch", true);

  // ── Lead creation + duplicates ──
  const lead1 = await svc.createLead(SUPER, { phone: "0912 345 6789", fullName: "علی رضایی", city: "مشهد", propertyType: "باغ ویلا" });
  check("lead created with normalized phone", lead1.phoneE164 === "+989123456789");
  await assert.rejects(() => svc.createLead(SUPER, { phone: "+989123456789" }), /DUPLICATE_PHONE|تکراری|phone/i);
  check("duplicate phone structurally rejected", true);
  await assert.rejects(() => svc.createLead(SUPER, { phone: "02112345678" }), /INVALID_PHONE|معتبر/i);
  check("invalid phone rejected", true);

  // ── Public opt-in ──
  const pub = await leadsMod.publicSubscribe({ phone: "۰۹۳۵۱۲۳۴۵۶۷", fullName: "سمیرا کاظمی", city: "مشهد", consentAccepted: true, ip: "127.0.0.1" });
  check("public opt-in creates lead + consent", !!pub.id && pub.phoneMasked.length === 12, JSON.stringify(pub));
  await assert.rejects(() => leadsMod.publicSubscribe({ phone: "09361234567", consentAccepted: false }), /CONSENT_REQUIRED/);
  check("public opt-in without consent flag rejected", true);
  const pubLead = await db.marketingLead.findUnique({ where: { phoneE164: "+989351234567" } });
  check("opt-in lead is consent-GRANTED + QUALIFIED", pubLead.consentStatus === "GRANTED" && pubLead.status === "QUALIFIED");

  // Re-opt-in must never downgrade terminal lanes or unblock a BLOCKED lead.
  await leadsMod.publicSubscribe({ phone: "09371234567", fullName: "صادق مقیمی", consentAccepted: true });
  await db.marketingLead.update({ where: { phoneE164: "+989371234567" }, data: { status: "CONVERTED" } });
  await leadsMod.publicSubscribe({ phone: "09371234567", consentAccepted: true });
  const convertedLead = await db.marketingLead.findUnique({ where: { phoneE164: "+989371234567" } });
  check("re-opt-in does not downgrade a CONVERTED lead", convertedLead.status === "CONVERTED", convertedLead.status);
  await leadsMod.publicSubscribe({ phone: "09381234567", fullName: "نرگس شریفی", consentAccepted: true });
  await db.marketingLead.update({ where: { phoneE164: "+989381234567" }, data: { status: "BLOCKED" } });
  await leadsMod.publicSubscribe({ phone: "09381234567", consentAccepted: true });
  const blockedLead = await db.marketingLead.findUnique({ where: { phoneE164: "+989381234567" } });
  check("re-opt-in cannot self-unblock a BLOCKED lead", blockedLead.status === "BLOCKED", blockedLead.status);

  // ── CSV import ──
  const csv = [
    "phone,fullName,city,رضایت,منبع رضایت",
    "09111111111,مریم احمدی,مشهد,بله,فرم نمایشگاه Gardening 1404",
    "09122222222,حسین کریمی,طرقبه,,,,",
    "0939,bad-row,,,",
    "09111111111,تکراری در فایل,,,",
    "09123456789,تکراری با موجود,,,",
    "۰۹۳۰۱۲۳۴۵۶۷,پارسی digits,مشهد,بله,لیک کاغذی امضاشده",
  ].join("\n");
  const report = await svc.importLeads(SUPER, csv);
  check("CSV: 3 rows created", report.created === 3, JSON.stringify(report));
  check("CSV: invalid phone flagged", report.invalidRows.length === 1 && report.invalidRows[0].reason === "INVALID_PHONE");
  check("CSV: in-file duplicate detected", report.duplicatesInFile === 1);
  check("CSV: existing duplicate detected", report.duplicatesExisting === 1);
  check("CSV: documented consent granted only when evidence exists", report.consentGranted === 2 && report.consentSkipped === 1);
  const noConsentLead = await db.marketingLead.findFirst({ where: { phoneE164: "+989122222222" } });
  check("CSV: undocumented-consent lead is CONSENT_REQUIRED", noConsentLead && noConsentLead.status === "CONSENT_REQUIRED" && noConsentLead.consentStatus !== "GRANTED");

  // ── Consent lifecycle ──
  await svc.grantConsent(ADMIN, lead1.id, "احراز تلفنی توسط مدیر");
  const consented1 = await consentMod.hasValidConsent(lead1.id);
  check("consent grant enables marketing eligibility", consented1 === true);
  const consentRows = await consentMod.consentHistory(lead1.id);
  check("consent ledger appended with source + version", consentRows.length === 1 && consentRows[0].source === "MANUAL_ADMIN" && !!consentRows[0].textVersion);
  await svc.revokeConsent(SUPER, lead1.id, "درخواست خود مالک");
  check("consent revoke disables eligibility", (await consentMod.hasValidConsent(lead1.id)) === false);
  const sup1 = await db.messageSuppression.findUnique({ where: { phoneE164: lead1.phoneE164 } });
  check("revoke adds global suppression row", !!sup1);
  await assert.rejects(() => svc.removeSuppression(ADMIN, sup1.id), /مدیر ارشد/);
  check("suppression removal is SUPER_ADMIN-only", true);
  await assert.rejects(() => svc.removeSuppression(SUPER, sup1.id), /رضایت معتبر/);
  check("suppression removal requires valid consent on the lead", true);

  // ── Campaign flow (DEMO send) ──
  const tpl = (await svc.listTemplates(ADMIN)).find((t) => t.isDefault);
  check("default template auto-seeded with exact business text", !!tpl && tpl.body === C.DEFAULT_TEMPLATE_BODY);
  await svc.grantConsent(ADMIN, noConsentLead.id, "مدرک تست");
  await svc.grantConsent(ADMIN, pubLead.id, "مدرک تست");

  const camp = await svc.createCampaign(ADMIN, {
    name: "کمپین تست رضایت‌محور", templateId: tpl.id, channels: ["SMS"],
    audienceFilter: { city: "مشهد" },
  });
  check("campaign created in DRAFT without approval", camp.status === "DRAFT" && !camp.approvedById);

  const resolved = await svc.resolveRecipients(ADMIN, camp.id);
  check("eligibility: only consented, addressable leads eligible", resolved.eligible === 3, JSON.stringify(resolved));
  const resolved2 = await svc.resolveRecipients(ADMIN, camp.id);
  check("resolve is idempotent (UNIQUE dedupeKey)", resolved2.eligible === resolved.eligible);

  const q1 = await svc.buildQueue(ADMIN, camp.id);
  check("queue built for eligible recipients", q1.queued === 3, JSON.stringify(q1));
  const q2 = await svc.buildQueue(ADMIN, camp.id);
  check("queue build is idempotent (no duplicate messages)", q2.queued === 0, JSON.stringify(q2));

  await assert.rejects(() => svc.approveCampaign(ADMIN, camp.id), /مدیر ارشد/);
  check("approval gate: ADMIN rejected", true);
  const approved = await svc.approveCampaign(SUPER, camp.id);
  check("approval gate: SUPER_ADMIN approves → RUNNING", approved.status === "RUNNING");
  await assert.rejects(() => svc.approveCampaign(SUPER, camp.id), /قبلاً/);
  check("double approval rejected (single explicit approval)", true);

  // Consent revoked AFTER queue build → must be SKIPPED, never sent
  const maryam = await db.marketingLead.findUnique({ where: { phoneE164: "+989111111111" } });
  await svc.revokeConsent(SUPER, maryam.id, "تست ایمنی صف");
  const tick = await svc.runQueueTick(SUPER);
  check("queue tick processes sends", tick.processed === 3, JSON.stringify(tick));
  const afterMsgs = await db.outboundMessage.findMany({ where: { campaignId: camp.id } });
  const skippedMsg = afterMsgs.find((m) => m.status === "SKIPPED");
  const sentMsgs = afterMsgs.filter((m) => m.status === "SENT");
  check("revoked-consent message SKIPPED at pre-send re-check", !!skippedMsg && skippedMsg.lastError === "CONSENT_REVOKED_OR_SUPPRESSED");
  check("consented messages sent via DEMO simulation", sentMsgs.length === 2 && sentMsgs.every((m) => m.provider === "DEMO" && m.providerStatus === "DEMO_SIMULATION"));
  const campAfter = await db.marketingCampaign.findUnique({ where: { id: camp.id } });
  check("campaign auto-completes when queue drains", campAfter.status === "COMPLETED");
  const sentLead = await db.marketingLead.findUnique({ where: { phoneE164: pubLead.phoneE164 } });
  check("lead status advanced to MESSAGE_SENT", sentLead.status === "MESSAGE_SENT");
  const hist = await db.leadHistoryEvent.findMany({ where: { leadId: pubLead.id } });
  check("lead history records MESSAGE_QUEUED + MESSAGE_SENT", hist.some((h) => h.type === "MESSAGE_QUEUED") && hist.some((h) => h.type === "MESSAGE_SENT"));

  // Frequency cap: a follow-up campaign must exclude already-messaged leads
  const camp2 = await svc.createCampaign(ADMIN, { name: "کمپین دوم", templateId: tpl.id, channels: ["SMS"], audienceFilter: { city: "مشهد" } });
  await svc.resolveRecipients(ADMIN, camp2.id);
  const ex = await svc.previewEligibility(ADMIN, camp2.id);
  check("frequency cap excludes leads messaged today", (ex.excluded["FREQUENCY_CAP"] ?? 0) >= 2, JSON.stringify(ex.excluded));

  // Re-resolving recipients on a paused campaign must never corrupt the
  // per-campaign snapshot: already-SENT rows stay SENT (no demotion).
  const campF2 = await svc.createCampaign(ADMIN, { name: "کمپین تست حل مجدد گیرندگان", templateId: tpl.id, channels: ["SMS"], audienceFilter: { city: "مشهد" } });
  const pubLeadRow = await db.marketingLead.findUnique({ where: { phoneE164: pubLead.phoneE164 } });
  await db.campaignRecipient.create({
    data: { campaignId: campF2.id, leadId: pubLeadRow.id, status: "SENT", sentAt: new Date(), dedupeKey: `mc:${campF2.id}:${pubLeadRow.id}` },
  });
  await db.marketingCampaign.update({ where: { id: campF2.id }, data: { status: "PAUSED" } });
  const ref2 = await svc.resolveRecipients(ADMIN, campF2.id);
  const sentRowAfter = await db.campaignRecipient.findUnique({ where: { dedupeKey: `mc:${campF2.id}:${pubLeadRow.id}` } });
  check("re-resolve keeps already-SENT recipients untouched",
    sentRowAfter.status === "SENT" && !sentRowAfter.excludeReason,
    JSON.stringify({ status: sentRowAfter.status, excludeReason: sentRowAfter.excludeReason, ref2 }));

  // Unconfigured provider honesty (real-send ON, no KAVENEGAR key)
  await settingsMod.setSetting("marketing.queue.realSendEnabled", "true");
  const camp3 = await svc.createCampaign(SUPER, { name: "کانال تنظیم‌نشده", templateId: tpl.id, channels: ["SMS"], audienceFilter: {} });
  await svc.resolveRecipients(ADMIN, camp3.id);
  const cap3 = await svc.previewEligibility(ADMIN, camp3.id);
  check("preview excludes frequency-capped + suppressed, others eligible", cap3.eligible >= 1, JSON.stringify(cap3.excluded));
  await svc.buildQueue(ADMIN, camp3.id);
  const approved3 = await svc.approveCampaign(SUPER, camp3.id);
  check("camp3 approved → RUNNING", approved3.status === "RUNNING");
  const tick3 = await svc.runQueueTick(SUPER);
  const msgs3 = await db.outboundMessage.findMany({ where: { campaignId: camp3.id } });
  check("unconfigured provider → SKIPPED PROVIDER_UNCONFIGURED (never fake-sent)",
    msgs3.length >= 1 && msgs3.every((m) => m.status === "SKIPPED" && m.lastError === "PROVIDER_UNCONFIGURED"), JSON.stringify(msgs3.map((m) => [m.status, m.lastError])));
  // Direct dispatch honesty check (no provider configured):
  const providersMod = await import("../src/server/marketing/providers.ts");
  // Credentials alone must not enable delivery when the provider switch is blank.
  process.env.KAVENEGAR_API_KEY = "test-key-never-used";
  process.env.KAVENEGAR_SENDER = "10000000000";
  process.env.MARKETING_SMS_PROVIDER = "";
  const realResult = await providersMod.dispatchMessage({ channel: "SMS", phoneE164: "+989301234567", message: "test", realSendEnabled: true });
  check("real SMS dispatch stays UNCONFIGURED without explicit provider opt-in", realResult.ok === false && realResult.error === "UNCONFIGURED", JSON.stringify(realResult));
  delete process.env.KAVENEGAR_API_KEY;
  delete process.env.KAVENEGAR_SENDER;
  const demoResult = await providersMod.dispatchMessage({ channel: "SMS", phoneE164: "+989301234567", message: "test", realSendEnabled: false });
  check("demo dispatch clearly labeled DEMO_SIMULATION", demoResult.ok === true && demoResult.providerStatus === "DEMO_SIMULATION");
  await settingsMod.setSetting("marketing.queue.realSendEnabled", "false");

  // WhatsApp channel with no credentials:
  const waResult = await providersMod.dispatchMessage({ channel: "WHATSAPP", phoneE164: "+989301234567", message: "x", realSendEnabled: true });
  check("whatsapp unconfigured → UNCONFIGURED", waResult.ok === false && waResult.error === "UNCONFIGURED");

  // Export permission + masking
  const maskedCsv = await svc.exportLeads(ADMIN, {}, false);
  check("ADMIN export masks phone numbers", maskedCsv.includes("*****") && !maskedCsv.includes("+989123456789"));
  const fullCsv = await svc.exportLeads(SUPER, {}, true);
  check("SUPER_ADMIN full export includes real numbers + is audited", fullCsv.includes("+989123456789"));
  const fullAudit = await db.auditLog.findFirst({ where: { action: "marketing.lead.export.full" } });
  check("full export audited", !!fullAudit);

  // Opportunity monitor: only official URLs, no phone storage
  await svc.addOpportunity(SUPER, { externalUrl: "https://divar.ir/v/villa-rental-mashhad/test123", title: "اجاره روزانه باغ ویلا استخردار طرقبه", city: "مشهد" });
  const opps = await svc.listOpportunities(SUPER, {});
  const opp = opps.items.find((o) => o.externalUrl.includes("villa-rental-mashhad"));
  check("opportunity stored with classified category", !!opp && !!opp.category, JSON.stringify(opp?.category));
  check("opportunity stores no phone data", !JSON.stringify(opp).match(/09\d{9}|\+989\d{9}/));
  await assert.rejects(() => svc.addOpportunity(SUPER, { externalUrl: "https://evil.example/v/x" }), /دیوار/);
  check("non-Divar URL rejected", true);
  await assert.rejects(() => svc.addOpportunity(SUPER, { externalUrl: "https://divar.ir/v/x/y", sourceKind: "AUTHORIZED_API" }), /مجاز|authorized/i);
  check("AUTHORIZED_API source rejected without env flag", true);
  const oppStatus = await svc.opportunitySourceStatus(SUPER);
  check("authorized source OFF by default + anti-harvesting flag", oppStatus.enabled === false && oppStatus.phoneHarvesting === "STRUCTURALLY_BLOCKED");

  // Automation settings validation
  const savedSettings = await svc.updateAutomationSettings(SUPER, { ratePerMinute: "500", frequencyCapPerDay: "99", quietStartHour: "2" });
  check("settings validation clamps out-of-range values", savedSettings.settings.ratePerMinute === 20 && savedSettings.settings.frequencyCapPerDay === 1 && savedSettings.settings.quietStartHour === 2, JSON.stringify(savedSettings.settings));
  await svc.updateAutomationSettings(SUPER, { quietStartHour: "9" });

  // Audit trail covers the whole flow
  const auditCount = await db.auditLog.count({ where: { action: { contains: "marketing." } } });
  check("marketing audit trail populated", auditCount >= 10, String(auditCount));
} finally {
  await db.$disconnect();
  try { fsSync.rmSync(tmpDb); } catch {}
}

console.log(`\n━━━ Summary: ${results.length - failed}/${results.length} passed, ${failed} failed ━━━`);
if (failed > 0) process.exit(1);
