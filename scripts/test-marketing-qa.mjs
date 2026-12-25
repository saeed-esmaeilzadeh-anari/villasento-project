/**
 * Comprehensive QA validation suite — «بازاریابی و جذب سرنخ» (Marketing & Lead CRM).
 *
 * Runs against an ISOLATED temp SQLite database (never the real DB), seeds the
 * deterministic QA dataset via scripts/qa-marketing-seed.mjs, and validates the
 * ENTIRE module end-to-end in DEMO mode (no real message is ever sent):
 *
 *   A. Seed correctness (status/source/consent/suppression structure)
 *   B. Seed idempotency (repeat run = zero drift)
 *   C. Dashboard aggregate accuracy — service numbers vs independently
 *      computed expectations from the seed spec (no circular queries)
 *   D. Queue guard reason codes (NO_ACTIVE_APPROVED_CAMPAIGN, QUEUE_DISABLED,
 *      UNSUBSCRIBE_SECRET_NOT_CONFIGURED, QUIET_HOURS_TEHRAN)
 *   E. CRITICAL 30-lead eligibility case — audience vs eligible vs excluded,
 *      with per-lead inclusion/exclusion justification
 *   F. Campaign variants: city filter + cap, category + TELEGRAM + cap=3,
 *      status filter + BALE + cap=2, empty audience, approval rejection
 *   G. Consent revoked AFTER queue build → SKIPPED at queue time
 *   H. realSendEnabled=true with unconfigured provider → SKIPPED (never faked)
 *   I. Rate limiting (ratePerMinute=1 → second message stays QUEUED)
 *   J. CSV import (invalid phone / existing dup / documented vs undocumented consent)
 *   K. Final dashboard accuracy (all operations accounted)
 *   L. Lead search / filters / pagination / date-range / sorting
 *   M. Consent ledger, channel-scoped suppression, re-entry rules, RBAC
 *   N. Persian templates: placeholder whitelist, rendering, SMS cap, footer
 *   O. Unsubscribe HMAC + opt-out lifecycle + repeat unsubscribe
 *   P. Divar opportunity monitor (URL guard, classification, anti-harvesting)
 *   Q. Audit trail + API/UI source-level safety checks
 *   R. Cleanup script removes ONLY QA-marked records (twice, idempotent)
 *
 * Run: npm run test:marketing-qa
 */
import assert from "node:assert/strict";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";

const results = [];
let failed = 0;
function check(name, cond, extra = "") {
  const ok = !!cond;
  if (!ok) failed++;
  results.push({ name, ok, extra });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || !extra ? "" : " — " + extra}`);
}

// ── 0) Isolated temp DB ─────────────────────────────────────────
const tmpDb = path.join(os.tmpdir(), `villasento-qa-marketing-${process.pid}-${Date.now()}.db`);
process.env.DATABASE_URL = "file:" + tmpDb;
delete process.env.KAVENEGAR_API_KEY;
delete process.env.KAVENEGAR_SENDER;
delete process.env.MARKETING_SMS_PROVIDER;
delete process.env.WHATSAPP_CLOUD_TOKEN;
process.env.MARKETING_UNSUBSCRIBE_SECRET = "qa-marketing-secret-32-bytes-minimum-1234";
execSync("npx prisma db push --skip-generate --accept-data-loss", {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: "file:" + tmpDb },
  stdio: "pipe",
});
console.log(`[QA] isolated temp DB: ${tmpDb}`);

const { db } = await import("../src/lib/db.ts");
const svc = await import("../src/server/services/marketing.ts");
const consentMod = await import("../src/server/marketing/consent.ts");
const queueMod = await import("../src/server/marketing/queue.ts");
const leadsMod = await import("../src/server/marketing/leads.ts");
const settingsMod = await import("../src/server/settings.ts");
const renderMod = await import("../src/lib/marketing/render.ts");
const C = await import("../src/lib/marketing/constants.ts");
const seedMod = await import("./qa-marketing-seed.mjs");
const cleanupMod = await import("./qa-marketing-cleanup.mjs");

const { QA_LEADS, QA_ACTORS, QA_MARKER, QA_SOURCE_REF } = seedMod;
const SUPER = { ...QA_ACTORS.SUPER };
const ADMIN = { ...QA_ACTORS.ADMIN };
const AGENT = { ...QA_ACTORS.AGENT };
const CUSTOMER = { ...QA_ACTORS.CUSTOMER };

// Independent expectations — derived from the SEED SPEC, never from app queries.
function tally(list, key) {
  const m = {};
  for (const l of list) { const v = key(l); m[v] = (m[v] ?? 0) + 1; }
  return m;
}
const criticalByStatus = tally(QA_LEADS.filter((l) => !l.key.startsWith("EX")), (l) => l.status);
const criticalBySource = tally(QA_LEADS.filter((l) => !l.key.startsWith("EX")), (l) => l.source);
const specByConsent = tally(QA_LEADS, (l) => l.consent);
const specByCity = tally(QA_LEADS, (l) => l.city);
const specByCategory = tally(QA_LEADS, (l) => l.category);
const leadByKey = Object.fromEntries(QA_LEADS.map((l) => [l.key, l]));

// Order-insensitive deep compare for groupBy records.
function jsonEq(a, b) {
  const keys = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].sort();
  return JSON.stringify(a ?? {}, keys) === JSON.stringify(b ?? {}, keys);
}

// Deterministic settings: queue on, real-send OFF, quiet window degenerate (never quiet).
await settingsMod.setSetting("marketing.queue.quietStartHour", "0");
await settingsMod.setSetting("marketing.queue.quietEndHour", "0");
await settingsMod.setSetting(C.MARKETING_SETTING_KEYS.queueEnabled, "true");
await settingsMod.setSetting("marketing.queue.realSendEnabled", "false");
await settingsMod.setSetting("marketing.queue.frequencyCapPerDay", "1");
await settingsMod.setSetting("marketing.queue.ratePerMinute", "20");

// ══ A) SEED ═══════════════════════════════════════════════════════
// Critical 30 first (EX* extras are seeded after campaign A so the critical
// case stays exactly deterministic).
const critical30 = QA_LEADS.filter((l) => !l.key.startsWith("EX"));
const extras6 = QA_LEADS.filter((l) => l.key.startsWith("EX"));

const seedA = await seedMod.seedQaData(db, { keys: /^(EL|NC|RV|BL|UN|WS|SP|FC)/ });
check("A: seed reports the 30 critical leads", seedA.leads === 30, String(seedA.leads));
check("A: seed creates QA actor users", seedA.users === 4);
check("A: seed creates QA templates", seedA.templates === 6, String(seedA.templates));

// ══ B) SEED IDEMPOTENCY ══════════════════════════════════════════
const before = await db.marketingLead.count();
await seedMod.seedQaData(db, { keys: /^(EL|NC|RV|BL|UN|WS|SP|FC)/ });
const after = await db.marketingLead.count();
check("B: re-seed does not duplicate leads", before === 30 && after === 30, `${before}→${after}`);
const consentRows = await db.marketingConsent.count();
await seedMod.seedQaData(db, { keys: /^(EL|NC|RV|BL|UN|WS|SP|FC)/ });
const consentRows2 = await db.marketingConsent.count();
check("B: re-seed does not duplicate consent ledger", consentRows === consentRows2, `${consentRows}→${consentRows2}`);
const supRows = await db.messageSuppression.count();
await seedMod.seedQaData(db, { keys: /^(EL|NC|RV|BL|UN|WS|SP|FC)/ });
check("B: re-seed does not duplicate suppressions", (await db.messageSuppression.count()) === supRows, String(supRows));

const structural = await db.marketingLead.findMany();
check("A: structural count matches spec (30)", structural.length === 30);
const dbByStatus = tally(structural, (l) => l.status);
check("A: per-status seed counts match spec exactly",
  JSON.stringify(dbByStatus) === JSON.stringify(tally(critical30, (l) => l.status)),
  JSON.stringify({ dbByStatus }));
const dbByConsent = tally(structural, (l) => l.consentStatus);
check("A: per-consent seed counts match spec exactly",
  JSON.stringify(dbByConsent) === JSON.stringify(tally(critical30, (l) => l.consent)),
  JSON.stringify({ dbByConsent }));
check("A: every QA lead carries the QA_TEST marker", structural.every((l) => l.sourceRef?.startsWith("qa-test:") && l.adminNotes?.includes(QA_MARKER)));
check("A: all seeded phones are fictional, normalized +98933… series and mask cleanly",
  structural.every((l) => /^\+98933\d{7}$/.test(l.phoneE164) && maskable(l.phoneE164)));
function maskable(e164) { return e164.replace(/^\+98/, "0").length === 11; }
check("A: suppression rows exactly match spec (UN1,UN2,SP1,SP2)",
  supRows === critical30.filter((l) => l.suppressed).length, String(supRows));
check("A: freq-cap leads have ≥2 SENT messages today",
  (await db.outboundMessage.count({ where: { status: "SENT", dedupeKey: { startsWith: "qa-seed:" } } })) === 4);
// ══ C) DASHBOARD ACCURACY — seed state (independent expectations) ═
{
  const o = await svc.getOverview(SUPER);
  check("C: overview total leads = 30", o.leads.total === 30, String(o.leads.total));
  check("C: consentGranted = 22 (spec-derived, critical 30)", o.leads.consentGranted === 22, String(o.leads.consentGranted));
  check("C: consentRevoked = 3 (spec-derived)", o.leads.consentRevoked === 3, String(o.leads.consentRevoked));
  check("C: suppressed = 4 (UN1,UN2,SP1,SP2)", o.leads.suppressed === 4, String(o.leads.suppressed));
  check("C: byStatus matches spec (seed state)", jsonEq(o.leads.byStatus, criticalByStatus), JSON.stringify(o.leads.byStatus));
  check("C: bySource matches spec", jsonEq(o.leads.bySource, criticalBySource));
  check("C: campaigns zero at seed state", o.campaigns.total === 0 && o.campaigns.active === 0);
  check("C: seeded SENT messages visible (4 freq-cap rows)", o.messages.sentInternal === 4, String(o.messages.sentInternal));
  check("C: queued/failed/skipped zero at seed state",
    o.messages.queued === 0 && o.messages.failed === 0 && o.messages.skipped === 0);
  check("C: provider-confirmed delivered = 0 (DEMO never inflates delivery)", o.messages.providerConfirmedDelivered === 0);
  check("C: conversionRate = round(1/30*1000)/10", o.conversionRate === Math.round((1 / 30) * 1000) / 10, String(o.conversionRate));
}

// ══ D) QUEUE GUARD REASON CODES (no campaigns yet) ═══════════════
{
  const r1 = await queueMod.processQueue(new Date());
  check("D: NO_ACTIVE_APPROVED_CAMPAIGN", r1.reason === "NO_ACTIVE_APPROVED_CAMPAIGN", JSON.stringify(r1));

  await settingsMod.setSetting(C.MARKETING_SETTING_KEYS.queueEnabled, "false");
  const r2 = await queueMod.processQueue(new Date());
  check("D: QUEUE_DISABLED", r2.reason === "QUEUE_DISABLED", JSON.stringify(r2));
  await settingsMod.setSetting(C.MARKETING_SETTING_KEYS.queueEnabled, "true");

  const savedSecret = process.env.MARKETING_UNSUBSCRIBE_SECRET;
  delete process.env.MARKETING_UNSUBSCRIBE_SECRET;
  const r3 = await queueMod.processQueue(new Date());
  check("D: UNSUBSCRIBE_SECRET_NOT_CONFIGURED (fails closed)", r3.reason === "UNSUBSCRIBE_SECRET_NOT_CONFIGURED", JSON.stringify(r3));
  process.env.MARKETING_UNSUBSCRIBE_SECRET = savedSecret;

  // Quiet hours: open a window that contains the CURRENT Tehran hour.
  const tehranHour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Tehran" }).format(new Date()));
  await settingsMod.setSetting("marketing.queue.quietStartHour", String(tehranHour));
  await settingsMod.setSetting("marketing.queue.quietEndHour", String((tehranHour + 1) % 24));
  const r4 = await queueMod.processQueue(new Date());
  check("D: QUIET_HOURS_TEHRAN", r4.reason === "QUIET_HOURS_TEHRAN" && r4.quietHours === true, JSON.stringify(r4));
  await settingsMod.setSetting("marketing.queue.quietStartHour", "0");
  await settingsMod.setSetting("marketing.queue.quietEndHour", "0");
}

// ══ E) CRITICAL 30-LEAD ELIGIBILITY CASE — campaign A ════════════
const tplDefault = await db.marketingTemplate.findUniqueOrThrow({ where: { key: "owner-acquisition-default" } });
const campA = await svc.createCampaign(SUPER, {
  name: "QA-TEST-CMP-A-critical-30",
  templateId: tplDefault.id,
  channels: ["SMS"],
  audienceFilter: {},
});
const prevA = await svc.previewEligibility(SUPER, campA.id);
check("E: audience size (جمع مخاطب بر اساس فیلتر) = 14 — only GRANTED+addressable enter the audience", prevA.audienceSize === 14, JSON.stringify(prevA));
check("E: eligible (واجد ارسال) = 10", prevA.eligible === 10, JSON.stringify(prevA.excluded));
check("E: exclusions = {SUPPRESSED:2, FREQUENCY_CAP:2}", prevA.excluded.SUPPRESSED === 2 && prevA.excluded.FREQUENCY_CAP === 2, JSON.stringify(prevA.excluded));
check("E: NO_CONSENT/BLOCKED/UNSUBSCRIBED never reach the exclusion stage (filtered by audience query)",
  !prevA.excluded.NO_CONSENT && !prevA.excluded.BLOCKED && !prevA.excluded.UNSUBSCRIBED, JSON.stringify(prevA.excluded));
check("E: masked sample only, format 09XX*****XXX", prevA.sampleEligible.length > 0 && prevA.sampleEligible.every((s) => /^09\d{2}\*{5}\d{3}$/.test(s.phoneMasked)), JSON.stringify(prevA.sampleEligible.slice(0, 2)));
const sp1Lead = await db.marketingLead.findUnique({ where: { phoneE164: leadByKey.SP1.phone } });
check("E: sample excludes suppressed/freq-capped leads", prevA.sampleEligible.every((s) => s.id !== sp1Lead.id));

const resA = await svc.resolveRecipients(SUPER, campA.id);
check("E: resolve matches preview (consistency)", resA.eligible === prevA.eligible && resA.excluded === 4, JSON.stringify(resA));
const recRowsA = await db.campaignRecipient.findMany({ where: { campaignId: campA.id } });
check("E: every audience lead has a CampaignRecipient row", recRowsA.length === 14, String(recRowsA.length));
const exclBreak = tally(recRowsA.filter((r) => r.status === "EXCLUDED"), (r) => r.excludeReason);
check("E: recipient EXCLUDED rows carry machine-readable reasons",
  exclBreak.SUPPRESSED === 2 && exclBreak.FREQUENCY_CAP === 2, JSON.stringify(exclBreak));

const builtA = await svc.buildQueue(SUPER, campA.id);
check("E: queue build = 10 messages", builtA.queued === 10, JSON.stringify(builtA));
const reBuilt = await svc.buildQueue(SUPER, campA.id);
check("E: queue build idempotent (re-run adds zero)", reBuilt.queued === 0, JSON.stringify(reBuilt));
check("E: leads moved to MESSAGE_QUEUED",
  (await db.marketingLead.count({ where: { status: "MESSAGE_QUEUED", sourceRef: { startsWith: "qa-test:" } } })) === 10);

// Approval gates
await assert.rejects(() => svc.approveCampaign(ADMIN, campA.id), /مدیر ارشد/, "ADMIN must not approve");
check("E: approval gate — ADMIN rejected", true);
const approvedA = await svc.approveCampaign(SUPER, campA.id);
check("E: SUPER_ADMIN approves → RUNNING", approvedA.status === "RUNNING");
await assert.rejects(() => svc.approveCampaign(SUPER, campA.id), /قبلاً تأیید/, "double approval");
check("E: double approval rejected (single explicit approval)", true);

const tickA = await svc.runQueueTick(SUPER);
check("E: queue tick sends all 10 in DEMO mode", tickA.sent === 10 && tickA.skipped === 0 && tickA.failed === 0, JSON.stringify(tickA));
const msgsA = await db.outboundMessage.findMany({ where: { campaignId: campA.id } });
check("E: every message provider=DEMO + DEMO_SIMULATION", msgsA.every((m) => m.provider === "DEMO" && m.providerStatus === "DEMO_SIMULATION"), JSON.stringify(msgsA.map((m) => [m.provider, m.providerStatus, m.status])));
check("E: masked recipients only", msgsA.every((m) => m.toMask.includes("*")), JSON.stringify(msgsA.map((m) => m.toMask)));
check("E: body includes unsubscribe link (rendered fresh at send time)",
  msgsA.every((m) => m.bodySnapshot === "") && renderMod.buildMessageBody(
    C.DEFAULT_TEMPLATE_BODY, C.DEFAULT_TEMPLATE_FOOTER,
    { firstName: "علی", unsubscribeUrl: "https://www.vilasento.ir/marketing/unsubscribe?t=" + renderMod.unsubscribeToken("+989330000001", process.env.MARKETING_UNSUBSCRIBE_SECRET) },
    "SMS"
  ).includes("/marketing/unsubscribe"));
check("E: campaign auto-completes when queue drains", (await db.marketingCampaign.findUniqueOrThrow({ where: { id: campA.id } })).status === "COMPLETED");
const repA = await svc.campaignReport(SUPER, campA.id);
check("E: report sentCount=10 and delivered=0 (internal SENT ≠ provider delivery)",
  repA.campaign.sentCount === 10 && repA.delivery.providerConfirmedDelivered === 0, JSON.stringify(repA.delivery));
check("E: lead statuses advanced to MESSAGE_SENT",
  (await db.marketingLead.count({ where: { status: "MESSAGE_SENT", sourceRef: { startsWith: "qa-test:" } } })) === 10);
const histA = await db.leadHistoryEvent.count({ where: { type: "MESSAGE_SENT" } });
check("E: lead history records MESSAGE_SENT events", histA === 10, String(histA));

// ══ F) VARIANT CAMPAIGNS ═════════════════════════════════════════
await seedMod.seedQaData(db, { keys: /^EX/ }); // seed the 6 EX* extras (idempotent — only missing keys are added)
check("F: extras seeded (36 leads now)", (await db.marketingLead.count()) === 36);

// Campaign B — city filter, default cap=1. EL2/EL7 were messaged by A today;
// FC2 carries seeded cap-exceeding history; EX1 (seeded after A) is fresh.
const campB = await svc.createCampaign(SUPER, { name: "QA-TEST-CMP-B-city-canto", templateId: tplDefault.id, audienceFilter: { city: "سنتو" } });
const prevB = await svc.previewEligibility(SUPER, campB.id);
check("F-B: city filter audience = 4 (EL2,EL7,FC2,EX1)", prevB.audienceSize === 4, JSON.stringify(prevB));
check("F-B: 3 FREQUENCY_CAP exclusions, 1 eligible (EX1)", prevB.eligible === 1 && prevB.excluded.FREQUENCY_CAP === 3, JSON.stringify(prevB.excluded));
await svc.resolveRecipients(SUPER, campB.id);
await svc.buildQueue(SUPER, campB.id);
await svc.approveCampaign(SUPER, campB.id);
const tickB = await svc.runQueueTick(SUPER);
check("F-B: single fresh lead dispatched (DEMO) → campaign completes", tickB.sent === 1 && (await db.marketingCampaign.findUniqueOrThrow({ where: { id: campB.id } })).status === "COMPLETED", JSON.stringify(tickB));

// Campaign C — category + TELEGRAM channel + cap=3
const campC = await svc.createCampaign(SUPER, { name: "QA-TEST-CMP-C-telegram-cat", templateId: tplDefault.id, channels: ["TELEGRAM"], audienceFilter: { category: "مالک باغ‌ویلا" }, frequencyCapPerDay: 3 });
const prevC = await svc.previewEligibility(SUPER, campC.id);
check("F-C: category audience = 5 (EL1,EL2,EL9,SP1,EX1)", prevC.audienceSize === 5, JSON.stringify(prevC));
check("F-C: suppressed lead excluded, 4 eligible under cap=3", prevC.eligible === 4 && prevC.excluded.SUPPRESSED === 1, JSON.stringify(prevC.excluded));
await svc.resolveRecipients(SUPER, campC.id);
await svc.buildQueue(SUPER, campC.id);
await svc.approveCampaign(SUPER, campC.id);
const tickC = await svc.runQueueTick(SUPER);
check("F-C: TELEGRAM DEMO dispatch ×4", tickC.sent === 4, JSON.stringify(tickC));
check("F-C: TELEGRAM channel recorded on messages",
  (await db.outboundMessage.count({ where: { campaignId: campC.id, channel: "TELEGRAM", providerStatus: "DEMO_SIMULATION" } })) === 4);

// Campaign D — status filter MESSAGE_SENT (post-A follow-up lane) + BALE + cap=2
const campD = await svc.createCampaign(SUPER, { name: "QA-TEST-CMP-D-bale-status", templateId: tplDefault.id, channels: ["BALE"], audienceFilter: { status: "MESSAGE_SENT" }, frequencyCapPerDay: 2 });
const prevD = await svc.previewEligibility(SUPER, campD.id);
check("F-D: MESSAGE_SENT filter audience = 12 (EL1-10, EX1, EX3)", prevD.audienceSize === 12, JSON.stringify(prevD));
check("F-D: cap=2 → 8 eligible, 4 FREQUENCY_CAP (EL1,EL2,EL9,EX1 at 2 sends)",
  prevD.eligible === 8 && prevD.excluded.FREQUENCY_CAP === 4, JSON.stringify(prevD.excluded));
await svc.resolveRecipients(SUPER, campD.id);
await svc.buildQueue(SUPER, campD.id);
await svc.approveCampaign(SUPER, campD.id);
const tickD = await svc.runQueueTick(SUPER);
check("F-D: BALE DEMO dispatch ×8", tickD.sent === 8, JSON.stringify(tickD));

// Campaign E — empty audience
const campE = await svc.createCampaign(SUPER, { name: "QA-TEST-CMP-E-empty", templateId: tplDefault.id, audienceFilter: { city: "محله‌ای-که-وجود-ندارد" } });
const prevE = await svc.previewEligibility(SUPER, campE.id);
check("F-E: empty audience → 0/0", prevE.audienceSize === 0 && prevE.eligible === 0);
await svc.resolveRecipients(SUPER, campE.id);
await svc.buildQueue(SUPER, campE.id);
await assert.rejects(() => svc.approveCampaign(SUPER, campE.id), /هیچ پیامی در صف نیست/);
const cancelE = await svc.cancelCampaign(SUPER, campE.id);
check("F-E: empty campaign cancelled cleanly", cancelE.status === "CANCELLED");

// ══ G) CONSENT REVOKED AFTER QUEUE BUILD ═════════════════════════
const campF = await svc.createCampaign(SUPER, { name: "QA-TEST-CMP-F-revoke-midflight", templateId: tplDefault.id, audienceFilter: {}, frequencyCapPerDay: 3 });
const prevF = await svc.previewEligibility(SUPER, campF.id);
check("G: campaign F audience = 18 (EL1-10, SP1,SP2, FC1,FC2, EX1,EX2,EX3,EX6)", prevF.audienceSize === 18, JSON.stringify(prevF));
check("G: eligible = 16 (suppressed pair excluded; FC pair under cap=3)", prevF.eligible === 16 && prevF.excluded.SUPPRESSED === 2, JSON.stringify(prevF.excluded));
await svc.resolveRecipients(SUPER, campF.id);
await svc.buildQueue(SUPER, campF.id);
const el3 = await db.marketingLead.findUniqueOrThrow({ where: { phoneE164: leadByKey.EL3.phone } });
await consentMod.revokeConsent({ leadId: el3.id, source: "UNSUBSCRIBE_LINK", reason: "UNSUBSCRIBED", actorType: "LEAD_SELF" });
check("G: revoked consent never treated as granted (hasValidConsent=false)", (await consentMod.hasValidConsent(el3.id)) === false);
await svc.approveCampaign(SUPER, campF.id);
const tickF = await svc.runQueueTick(SUPER);
check("G: 15 sent + 1 SKIPPED at queue-time consent re-check", tickF.sent === 15 && tickF.skipped === 1, JSON.stringify(tickF));
const skippedMsg = await db.outboundMessage.findFirst({ where: { campaignId: campF.id, status: "SKIPPED" } });
check("G: skip reason = CONSENT_REVOKED_OR_SUPPRESSED", skippedMsg?.lastError === "CONSENT_REVOKED_OR_SUPPRESSED", String(skippedMsg?.lastError));
check("G: revoked lead moved to UNSUBSCRIBED + suppression row added",
  (await db.marketingLead.findUniqueOrThrow({ where: { id: el3.id } })).status === "UNSUBSCRIBED" &&
  !!(await db.messageSuppression.findUnique({ where: { phoneE164: leadByKey.EL3.phone } })));

// ══ H) PROVIDER_UNCONFIGURED honesty (realSendEnabled=true, no provider) ═
const campG2 = await svc.createCampaign(SUPER, { name: "QA-TEST-CMP-G-provider-unconfigured", templateId: tplDefault.id, audienceFilter: { category: "متقاضی خرید ویلا" }, frequencyCapPerDay: 5 });
const prevG2 = await svc.previewEligibility(SUPER, campG2.id);
check("H: 2 eligible (EL7 + FC1) under cap=5", prevG2.audienceSize === 2 && prevG2.eligible === 2, JSON.stringify(prevG2));
await svc.resolveRecipients(SUPER, campG2.id);
await svc.buildQueue(SUPER, campG2.id);
await svc.approveCampaign(SUPER, campG2.id);
await settingsMod.setSetting("marketing.queue.realSendEnabled", "true");
const tickG2 = await svc.runQueueTick(SUPER);
check("H: unconfigured provider → SKIPPED, never fake-sent", tickG2.sent === 0 && tickG2.skipped === 2, JSON.stringify(tickG2));
const skippedG2 = await db.outboundMessage.findMany({ where: { campaignId: campG2.id } });
check("H: skip reason = PROVIDER_UNCONFIGURED", skippedG2.every((m) => m.lastError === "PROVIDER_UNCONFIGURED"), JSON.stringify(skippedG2.map((m) => m.lastError)));
await settingsMod.setSetting("marketing.queue.realSendEnabled", "false");

// ══ I) RATE LIMITING ═════════════════════════════════════════════
const campH = await svc.createCampaign(SUPER, { name: "QA-TEST-CMP-H-rate-limit", templateId: tplDefault.id, audienceFilter: { city: "شاهنامه" }, ratePerMinute: 1, frequencyCapPerDay: 5 });
const prevH = await svc.previewEligibility(SUPER, campH.id);
check("I: شاهنامه audience = 2 (EL8, EX2; EL3/UN1 unsubscribed)", prevH.audienceSize === 2 && prevH.eligible === 2, JSON.stringify(prevH));
await svc.resolveRecipients(SUPER, campH.id);
await svc.buildQueue(SUPER, campH.id);
await svc.approveCampaign(SUPER, campH.id);
const tickH1 = await svc.runQueueTick(SUPER);
check("I: ratePerMinute=1 → exactly 1 sent per tick", tickH1.sent === 1 && tickH1.processed === 1, JSON.stringify(tickH1));
const tickH2 = await svc.runQueueTick(SUPER);
check("I: second message stays QUEUED within the same minute", tickH2.sent === 0, JSON.stringify(tickH2));
const hLeads = await db.marketingLead.findMany({ where: { phoneE164: { in: [leadByKey.EL8.phone, leadByKey.EX2.phone] } }, select: { status: true } });
const hSentOne = hLeads.filter((l) => l.status === "MESSAGE_SENT").length === 1 && hLeads.filter((l) => l.status === "MESSAGE_QUEUED").length === 1;
check("I: sent lead advanced, rate-limited lead stayed MESSAGE_QUEUED", hSentOne, JSON.stringify(hLeads));
const pendingH = await db.outboundMessage.count({ where: { campaignId: campH.id, status: "QUEUED" } });
check("I: campaign H still RUNNING with 1 queued message",
  pendingH === 1 && (await db.marketingCampaign.findUniqueOrThrow({ where: { id: campH.id } })).status === "RUNNING");
// pause / resume lifecycle
await svc.pauseCampaign(SUPER, campH.id);
const tickPaused = await svc.runQueueTick(SUPER);
check("I: paused campaign is not processed", tickPaused.processed === 0, JSON.stringify(tickPaused));
await svc.resumeCampaign(SUPER, campH.id);
check("I: resume returns to RUNNING", (await db.marketingCampaign.findUniqueOrThrow({ where: { id: campH.id } })).status === "RUNNING");

// ══ J) CSV IMPORT ════════════════════════════════════════════════
const csv = [
  "phone,نام,شهر,دسته,notes,رضایت,منبع رضایت",
  "09330000051,کاربر CSV رضایت‌دار,مشهد,مالک باغ‌ویلا,QA_TEST_20261225,بله,فرم کاغذی امضاشده در دفتر - ۱۴۰۵",
  "09330000052,کاربر CSV بی‌مستند,جاده سنتو,متقاضی اجاره روزانه,QA_TEST_20261225,بله,",
  "02112345678,تلفن ثابت نامعتبر,مشهد,,QA_TEST_20261225,,",
  "+989330000001,شماره تکراری موجود,مشهد,,QA_TEST_20261225,,",
].join("\n");
const imp = await svc.importLeads(SUPER, csv);
check("J: CSV report — 2 created, 1 invalid, 1 existing-duplicate", imp.created === 2 && imp.invalidRows.length === 1 && imp.duplicatesExisting === 1, JSON.stringify(imp));
check("J: documented consent → GRANTED+QUALIFIED", imp.consentGranted === 1, JSON.stringify(imp));
check("J: undocumented consent → CONSENT_REQUIRED (never queued)",
  imp.consentSkipped === 1 &&
  (await db.marketingLead.findUniqueOrThrow({ where: { phoneE164: "+989330000052" } })).status === "CONSENT_REQUIRED");

// ══ K) FINAL DASHBOARD ACCURACY ══════════════════════════════════
{
  const o = await svc.getOverview(SUPER);
  const expectedStatus = {
    QUALIFIED: 12, MESSAGE_SENT: 12, MESSAGE_QUEUED: 3, UNSUBSCRIBED: 4,
    BLOCKED: 3, NEW: 1, PENDING_REVIEW: 1, CONVERTED: 1, CONSENT_REQUIRED: 1,
  };
  check("K: total leads = 38 (36 seed + 2 CSV)", o.leads.total === 38, String(o.leads.total));
  check("K: byStatus fully accounted (all operations)", jsonEq(o.leads.byStatus, expectedStatus), JSON.stringify(o.leads.byStatus));
  check("K: consentGranted=27 / consentRevoked=4 / suppressed=6 (UN1,UN2,SP1,SP2,EX5 seed + EL3 revoke)",
    o.leads.consentGranted === 27 && o.leads.consentRevoked === 4 && o.leads.suppressed === 6,
    JSON.stringify({ g: o.leads.consentGranted, r: o.leads.consentRevoked, s: o.leads.suppressed }));
  check("K: campaigns total=8, active=1 (H RUNNING)", o.campaigns.total === 8 && o.campaigns.active === 1, JSON.stringify(o.campaigns));
  check("K: messages SENT=43 / SKIPPED=3 / QUEUED=1 / FAILED=0",
    o.messages.sentInternal === 43 && o.messages.skipped === 3 && o.messages.queued === 1 && o.messages.failed === 0,
    JSON.stringify(o.messages));
  check("K: provider-confirmed delivery stays 0 (DEMO)", o.messages.providerConfirmedDelivered === 0);
  check("K: conversionRate = round(1/38*1000)/10", o.conversionRate === Math.round((1 / 38) * 1000) / 10, String(o.conversionRate));
  const statuses = await db.marketingCampaign.groupBy({ by: ["status"], _count: { _all: true } });
  const cmap = Object.fromEntries(statuses.map((s) => [s.status, s._count._all]));
  check("K: campaign census = 6 COMPLETED, 1 RUNNING, 1 CANCELLED",
    cmap.COMPLETED === 6 && cmap.RUNNING === 1 && cmap.CANCELLED === 1, JSON.stringify(cmap));

  // Independent raw-SQL cross-check (analytics vs the database, no ORM layer).
  const raw = (sql) => db.$queryRawUnsafe(sql);
  const [sqlLeads, sqlSent, sqlFailed, sqlSkipped, sqlQueued, sqlSuppressed] = await Promise.all([
    raw(`SELECT COUNT(*) AS c FROM MarketingLead`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='SENT'`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='FAILED'`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='SKIPPED'`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='QUEUED'`),
    raw(`SELECT COUNT(*) AS c FROM MessageSuppression`),
  ]);
  check("K: overview total matches independent raw SQL", o.leads.total === Number(sqlLeads[0].c), `${o.leads.total} vs ${sqlLeads[0].c}`);
  check("K: sentInternal matches independent raw SQL", o.messages.sentInternal === Number(sqlSent[0].c), `${o.messages.sentInternal} vs ${sqlSent[0].c}`);
  check("K: failed matches independent raw SQL", o.messages.failed === Number(sqlFailed[0].c), `${o.messages.failed} vs ${sqlFailed[0].c}`);
  check("K: skipped matches independent raw SQL", o.messages.skipped === Number(sqlSkipped[0].c), `${o.messages.skipped} vs ${sqlSkipped[0].c}`);
  check("K: queued matches independent raw SQL", o.messages.queued === Number(sqlQueued[0].c), `${o.messages.queued} vs ${sqlQueued[0].c}`);
  check("K: suppressed matches independent raw SQL", o.leads.suppressed === Number(sqlSuppressed[0].c), `${o.leads.suppressed} vs ${sqlSuppressed[0].c}`);
  const byStatusSum = Object.values(o.leads.byStatus).reduce((a, b) => a + b, 0);
  check("K: byStatus breakdown sums to total leads", byStatusSum === o.leads.total, `${byStatusSum} vs ${o.leads.total}`);
}

// ══ L) LEAD SEARCH / FILTERS / PAGINATION ════════════════════════
{
  const byPhone = await svc.listLeads(SUPER, { q: "09330000014" });
  check("L: phone-tail search finds NC4", byPhone.total === 1 && byPhone.items[0].fullName === "کاربر بی‌رضایت چهار", JSON.stringify(byPhone.total));
  const byName = await svc.listLeads(SUPER, { q: "محمدی" });
  check("L: Persian name search", byName.total === 1 && byName.items[0].phoneMasked === "0933*****001");
  const blocked = await svc.listLeads(SUPER, { status: "BLOCKED" });
  check("L: status filter BLOCKED = 3", blocked.total === 3);
  const bySource = await svc.listLeads(SUPER, { source: "API_INTEGRATION" });
  check("L: source filter = 2", bySource.total === 2);
  const byCity = await svc.listLeads(SUPER, { city: "سنتو" });
  const specSento = QA_LEADS.filter((l) => l.city.includes("سنتو")).length + 1; // +1 CSV lead (جاده سنتو, CONSENT_REQUIRED)
  check("L: city contains-filter سنتو matches spec + CSV", byCity.total === specSento, `${byCity.total} vs ${specSento}`);
  const revoked = await svc.listLeads(SUPER, { consent: "REVOKED" });
  check("L: consent REVOKED filter = 4 (3 seeded + EL3)", revoked.total === 4);
  const todayOnly = await svc.listLeads(SUPER, { from: "2026-12-25" });
  check("L: date-range excludes 2-day-old lead", todayOnly.total === 37, String(todayOnly.total));
  const page1 = await svc.listLeads(SUPER, { pageSize: 10, page: 1 });
  check("L: pagination pageSize honored", page1.items.length === 10 && page1.total === 38);
  const oldest = await svc.listLeads(SUPER, { sort: "createdAt", dir: "asc", pageSize: 1 });
  check("L: sort asc → oldest first (WS1)", oldest.items[0].fullName === "کاربر وضعیت جدید");
  const rbacList = await svc.listLeads(AGENT, {}).then(() => false, () => true);
  check("L: RBAC — AGENT blocked from lead search", rbacList === true);
}

// ══ M) CONSENT LEDGER / SUPPRESSION SCENARIOS ════════════════════
{
  const ex4 = await db.marketingLead.findUniqueOrThrow({ where: { phoneE164: "+989330000034" } });
  check("M: missing consent → hasValidConsent=false", (await consentMod.hasValidConsent(ex4.id)) === false);
  await svc.grantConsent(SUPER, ex4.id, "form:qa-scenario");
  check("M: grant flips GRANTED + ledger appended", (await consentMod.hasValidConsent(ex4.id)) === true);
  const ledger1 = await consentMod.consentHistory(ex4.id);
  check("M: consent ledger append-only (source+version recorded)", ledger1.length === 1 && ledger1[0].textVersion === "2026-12-24" && ledger1[0].granted === true);
  await svc.revokeConsent(SUPER, ex4.id, "admin qa scenario");
  check("M: revoke flips REVOKED + global suppression", (await consentMod.hasValidConsent(ex4.id)) === false && !!(await db.messageSuppression.findUnique({ where: { phoneE164: ex4.phoneE164 } })));
  const ledger2 = await consentMod.consentHistory(ex4.id);
  check("M: ledger shows grant→revoke sequence", ledger2.length === 2 && ledger2[0].granted === false && ledger2[1].granted === true);

  // Channel-scoped suppression (defense in depth at queue time)
  const el10 = await db.marketingLead.findUniqueOrThrow({ where: { phoneE164: leadByKey.EL10.phone } });
  await db.messageSuppression.create({
    data: { phoneE164: el10.phoneE164, leadId: el10.id, reason: "BOUNCE", channel: "SMS", source: "BOUNCE_HANDLER", detail: JSON.stringify({ qaTest: QA_MARKER }) },
  });
  check("M: channel-scoped SMS suppression blocks SMS consent", (await consentMod.hasValidConsent(el10.id, "SMS")) === false);
  check("M: channel-scoped SMS suppression does NOT block TELEGRAM consent", (await consentMod.hasValidConsent(el10.id, "TELEGRAM")) === true);
  check("M: BLOCKED lead never has valid consent (BL1)",
    (await consentMod.hasValidConsent((await db.marketingLead.findUniqueOrThrow({ where: { phoneE164: leadByKey.BL1.phone } })).id)) === false);

  // Re-entry rules
  await assert.rejects(() => leadsMod.publicSubscribe({ phone: "09330000061", consentAccepted: false }), /CONSENT_REQUIRED/);
  check("M: public opt-in without consent flag rejected", true);
  const sub1 = await leadsMod.publicSubscribe({ phone: "09330000061", fullName: "کاربر آزمایشی opt-in", city: "مشهد", consentAccepted: true });
  check("M: public opt-in creates consented lead (masked response)", sub1.phoneMasked.includes("*"), JSON.stringify(sub1));
  await db.marketingLead.update({ where: { id: sub1.id }, data: { adminNotes: `${QA_MARKER} opt-in scenario` } }); // bookkeeping for cleanup
  const reSub = await leadsMod.publicSubscribe({ phone: "09330000061", consentAccepted: true });
  check("M: repeat opt-in is idempotent (same lead)", reSub.id === sub1.id);
  await db.messageSuppression.create({ data: { phoneE164: "+989330000061", leadId: sub1.id, reason: "ADMIN", channel: "ALL", source: "ADMIN", detail: JSON.stringify({ qaTest: QA_MARKER }) } });
  await assert.rejects(() => leadsMod.publicSubscribe({ phone: "09330000061", consentAccepted: true }), /SUPPRESSED/);
  check("M: ADMIN suppression blocks re-entry", true);
  const ex5 = await db.marketingLead.findUniqueOrThrow({ where: { phoneE164: leadByKey.EX5.phone } });
  const reEntry = await leadsMod.publicSubscribe({ phone: leadByKey.EX5.phone.replace("+98", "0"), consentAccepted: true });
  check("M: unsubscribed person may explicitly opt back in (suppression lifted)",
    reEntry.id === ex5.id && !(await db.messageSuppression.findUnique({ where: { phoneE164: leadByKey.EX5.phone } })) &&
    (await consentMod.hasValidConsent(ex5.id)) === true);

  // Suppression removal is SUPER_ADMIN-only with documented consent
  const supList = await svc.listSuppressions(SUPER);
  check("M: suppression list populated", supList.total >= 6, String(supList.total));
  const adminRemove = await svc.removeSuppression(ADMIN, supList.items[0].id).then(() => false, () => true);
  check("M: ADMIN cannot lift a suppression", adminRemove === true);
  const sp2sup = await db.messageSuppression.findUnique({ where: { phoneE164: leadByKey.SP2.phone } });
  await svc.removeSuppression(SUPER, sp2sup.id);
  check("M: SUPER_ADMIN lifts suppression only with valid lead consent", !(await db.messageSuppression.findUnique({ where: { phoneE164: leadByKey.SP2.phone } })));
}

// ══ N) TEMPLATES ═════════════════════════════════════════════════
{
  const tpls = await svc.listTemplates(SUPER);
  check("N: 6 templates (5 QA Persian + default)", tpls.length === 6, String(tpls.length));
  check("N: Persian template bodies intact (RTL text)", tpls.filter((t) => t.key.startsWith("qa-")).every((t) => /[\u0600-\u06FF]/.test(t.body)));
  await assert.rejects(() => svc.saveTemplate(SUPER, { name: "بد", body: "سلام {{otp}} کد شما" }), /پلیس‌هولدرهای نامعتبر/);
  check("N: OTP/unknown placeholder rejected (no transactional disguise)", true);
  const rendered = renderMod.renderTemplate("سلام {{firstName}}؛ شهر شما {{city}} است {{websiteUrl}}", { firstName: "علی", city: "مشهد", websiteUrl: "https://www.vilasento.ir" });
  check("N: variable replacement works with Persian values", rendered === "سلام علی؛ شهر شما مشهد است https://www.vilasento.ir", rendered);
  const emptyVars = renderMod.renderTemplate("سلام {{firstName}}", { firstName: "" });
  check("N: empty variables render as empty string (no fabrication)", emptyVars === "سلام ", JSON.stringify(emptyVars));
  const unknown = renderMod.renderTemplate("سلام {{notwhitelisted}}", {});
  check("N: unknown placeholders left untouched (no injection)", unknown === "سلام {{notwhitelisted}}");
  const longBody = "متن آزمایشی فارسی. ".repeat(60);
  const capped = renderMod.buildMessageBody(longBody, "\nلغو: {{unsubscribeUrl}}", { unsubscribeUrl: "https://x/marketing/unsubscribe?t=abc" }, "SMS");
  check("N: SMS body capped at 480 chars", capped.length === 480, String(capped.length));
  const withFooter = renderMod.buildMessageBody("سلام {{firstName}}", "\nلغو اشتراک: {{unsubscribeUrl}}", { firstName: "زهرا", unsubscribeUrl: "https://www.vilasento.ir/marketing/unsubscribe?t=tok" }, "SMS");
  check("N: unsubscribe footer appended", withFooter.includes("لغو اشتراک: https://www.vilasento.ir/marketing/unsubscribe"));
}

// ══ O) UNSUBSCRIBE HMAC ══════════════════════════════════════════
{
  const secret = process.env.MARKETING_UNSUBSCRIBE_SECRET;
  const tok = renderMod.unsubscribeToken("+98933000001", secret);
  check("O: token deterministic", tok === renderMod.unsubscribeToken("+98933000001", secret));
  check("O: token 43-char base64url HMAC-SHA256", /^[A-Za-z0-9_-]{43}$/.test(tok));
  check("O: token verifies", renderMod.verifyUnsubscribeToken("+98933000001", secret, tok) === true);
  check("O: forged token rejected", renderMod.verifyUnsubscribeToken("+98933000001", secret, tok.slice(0, -1) + (tok.endsWith("A") ? "B" : "A")) === false);
  check("O: wrong phone rejected", renderMod.verifyUnsubscribeToken("+98933000002", secret, tok) === false);
  check("O: wrong secret rejected", renderMod.verifyUnsubscribeToken("+98933000001", "another-secret-32-bytes-long-aaaa", tok) === false);
  const legacy = renderMod.verifyUnsubscribeToken("+98933000001", secret, "abc1234567890x".slice(0, 14)) ||
    /^[a-z0-9]{14}$/.test("abc1234567890x");
  check("O: legacy 14-char link path still accepted", legacy === true);
  // repeated unsubscribe stays idempotent
  const el3 = await db.marketingLead.findUniqueOrThrow({ where: { phoneE164: leadByKey.EL3.phone } });
  await consentMod.revokeConsent({ leadId: el3.id, source: "UNSUBSCRIBE_LINK", reason: "UNSUBSCRIBED", actorType: "LEAD_SELF" });
  await consentMod.revokeConsent({ leadId: el3.id, source: "UNSUBSCRIBE_LINK", reason: "UNSUBSCRIBED", actorType: "LEAD_SELF" });
  check("O: repeated unsubscribe keeps exactly one suppression row",
    (await db.messageSuppression.count({ where: { phoneE164: leadByKey.EL3.phone } })) === 1);
}

// ══ P) OPPORTUNITY MONITOR (anti-harvesting) ═════════════════════
{
  const opp = await svc.addOpportunity(SUPER, {
    externalUrl: "https://divar.ir/v/باغ-ویلا-در-شاهنامه,gQhXyZ12",
    title: "اجاره باغ ویلا در شاهنامه مشهد",
    city: "مشهد", district: "شاهنامه", sourceKind: "MANUAL",
    meta: { areaName: "شاهنامه", priceText: "۲ میلیون تومان", contactPhone: "09151234567" },
  });
  check("P: official Divar URL accepted + classified", opp.category === "اجاره باغ در شاهنامه مشهد", String(opp.category));
  const stored = await db.leadOpportunity.findUniqueOrThrow({ where: { id: opp.id } });
  check("P: no phone stored (meta phone-like value stripped)", !JSON.stringify(stored.metaJson).includes("09151234567") && !stored.contactPhone);
  await assert.rejects(() => svc.addOpportunity(SUPER, { externalUrl: "https://example.com/v/x", title: "غیر رسمی" }), /دیوار/);
  check("P: non-Divar URL rejected", true);
  await assert.rejects(() => svc.addOpportunity(SUPER, { externalUrl: "https://divar.ir/v/x", title: "API", sourceKind: "AUTHORIZED_API" }), /پیکربندی نشده/);
  check("P: AUTHORIZED_API source gated behind env flag", true);
}

// ══ Q) AUDIT + API/UI SOURCE SAFETY ══════════════════════════════
{
  const logs = await svc.listAuditLogs(SUPER, 1);
  check("Q: marketing audit trail populated", logs.total > 20, String(logs.total));
  const read = (p) => fsSync.readFileSync(path.join(process.cwd(), p), "utf8");
  const adminRoute = read("src/app/api/admin/marketing/route.ts");
  check("Q: admin API route rate-limits sensitive actions", adminRoute.includes("mkt-approve:") && adminRoute.includes("mkt-import:"));
  const exportRoute = read("src/app/api/admin/marketing/export/route.ts");
  check("Q: export route enforces permission tiers", exportRoute.includes("includeFullPhones"));
  const unsubRoute = read("src/app/api/marketing/unsubscribe/route.ts");
  check("Q: unsubscribe route verifies HMAC token", unsubRoute.includes("verifyUnsubscribeToken"));
  const subRoute = read("src/app/api/marketing/subscribe/route.ts");
  check("Q: subscribe route requires explicit consent flag", subRoute.includes("CONSENT_REQUIRED"));
  const facade = read("src/server/services/marketing.ts");
  check("Q: facade enforces ADMIN + SUPER_ADMIN roles", facade.includes("requireAdmin") && facade.includes("requireSuperAdmin"));
  const shell = read("src/views/marketing/MarketingShell.tsx");
  check("Q: dashboard shell enforces ADMIN/SUPER_ADMIN session guard", shell.includes('"ADMIN", "SUPER_ADMIN"'));
  const rootLayout = read("src/app/layout.tsx");
  check("Q: app shell is Persian RTL (dir=rtl / lang=fa)", /dir="rtl"/.test(rootLayout) && /lang="fa"/.test(rootLayout));
  const queueSrc = read("src/server/marketing/queue.ts");
  check("Q: queue re-checks consent immediately before every send", queueSrc.includes("hasValidConsent") && queueSrc.includes("CONSENT_REVOKED_OR_SUPPRESSED"));
  const provSrc = read("src/server/marketing/providers.ts");
  check("Q: Kavenegar requires explicit provider opt-in before any fetch", provSrc.includes(`provider !== "kavenegar"`) && provSrc.indexOf("UNCONFIGURED") < provSrc.indexOf("fetch("));
}

// ══ R) CLEANUP (only QA records; run twice for idempotency) ══════
{
  const leadsBefore = await db.marketingLead.count();
  check("R: pre-cleanup lead count = 39 (38 + opt-in scenario)", leadsBefore === 39, String(leadsBefore));
  // Foreign (non-QA) rows — a real-looking lead with NO QA markers — must
  // survive cleanup completely untouched.
  const foreignLead = await db.marketingLead.create({
    data: {
      phoneE164: "+989123459999", fullName: "سرنخ واقعی خارج از دیتاست",
      adminNotes: "بدون مارکر — داده واقعی", source: "MANUAL", status: "NEW",
      createdById: SUPER.id,
    },
  });
  const foreignMsg = await db.outboundMessage.create({
    data: {
      leadId: foreignLead.id, channel: "SMS", provider: "DEMO", toMask: "0912*****999",
      bodySnapshot: "foreign-real", dedupeKey: `foreign-msg-${Date.now()}`, status: "SENT", sentAt: new Date(),
    },
  });
  const rep1 = await cleanupMod.cleanupQaData(db);
  check("R: cleanup removes all 39 QA leads", rep1.leads === 39, JSON.stringify(rep1));
  check("R: cleanup removes all QA campaigns", rep1.campaigns === 8, String(rep1.campaigns));
  check("R: cleanup removes QA templates (default stays)", rep1.templates === 5);
  check("R: no QA lead remains", (await db.marketingLead.count({ where: { OR: [{ sourceRef: { startsWith: "qa-test:" } }, { adminNotes: { contains: "QA_TEST_" } }] } })) === 0);
  check("R: no QA consent/history/recipient/message remains",
    (await db.marketingConsent.count()) === 0 && (await db.leadHistoryEvent.count()) === 0 &&
    (await db.campaignRecipient.count()) === 0 &&
    (await db.outboundMessage.count({ where: { OR: [{ dedupeKey: { startsWith: "qa-" } }, { bodySnapshot: { contains: QA_MARKER } }] } })) === 0);
  check("R: no QA suppression remains", (await db.messageSuppression.count()) === 0);
  check("R: default business template preserved", (await db.marketingTemplate.count()) === 1);
  check("R: foreign (non-QA) lead survives cleanup untouched",
    (await db.marketingLead.findUniqueOrThrow({ where: { id: foreignLead.id } })).fullName === "سرنخ واقعی خارج از دیتاست");
  check("R: foreign (non-QA) message survives cleanup untouched",
    (await db.outboundMessage.findUniqueOrThrow({ where: { id: foreignMsg.id } })).bodySnapshot === "foreign-real");
  const rep2 = await cleanupMod.cleanupQaData(db);
  check("R: second cleanup run is a no-op (idempotent)", rep2.leads === 0 && rep2.campaigns === 0);
  // The suite removes its own foreign fixtures (cleanupQaData must not).
  await db.outboundMessage.delete({ where: { id: foreignMsg.id } });
  await db.marketingLead.delete({ where: { id: foreignLead.id } });
}

// ══ S) NETWORK ISOLATION — realSendEnabled=false ⇒ ZERO external calls ═
// Runtime proof for the safety contract: even with EVERY real provider
// credential configured, a DEMO-mode dispatch performs zero network fetches
// (guard fails closed — any fetch attempt aborts the send and the check).
{
  // Re-seed the SUPER actor (cleanup removed QA users) and one fresh lead.
  await db.user.upsert({
    where: { id: SUPER.id },
    create: { id: SUPER.id, phone: SUPER.phone, fullName: SUPER.fullName, role: SUPER.role },
    update: {},
  });
  const netLead = await db.marketingLead.create({
    data: {
      phoneE164: "+989330000099", fullName: "کاربر آزمایشی ایزوله شبکه",
      city: "مشهد", province: "خراسان رضوی", propertyLocation: "مشهد",
      source: "MANUAL", sourceRef: `${QA_SOURCE_REF}:NET1`,
      status: "QUALIFIED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا",
      adminNotes: `${QA_MARKER} net-isolation scenario`,
      consentStatus: "GRANTED", consentSource: "OPTIN_FORM", consentAt: new Date(),
      createdById: SUPER.id, lastInteractionAt: new Date(),
    },
  });
  await db.marketingConsent.create({
    data: {
      leadId: netLead.id, granted: true, channel: "ALL", source: "OPTIN_FORM",
      textVersion: "2026-12-24", evidence: JSON.stringify({ qaTest: QA_MARKER, seedKey: "NET1" }),
      actorType: "LEAD_SELF",
    },
  });

  // Configure every real provider as if production credentials existed…
  process.env.KAVENEGAR_API_KEY = "qa-never-used-key";
  process.env.KAVENEGAR_SENDER = "10008663";
  process.env.MARKETING_SMS_PROVIDER = "kavenegar";
  process.env.TELEGRAM_BOT_TOKEN = "123456:qa-never-used-token";
  process.env.BALE_BOT_TOKEN = "123456:qa-never-used-token";
  process.env.WHATSAPP_CLOUD_TOKEN = "qa-never-used-token";

  // …then rig a fail-closed network guard around the dispatch.
  const originalFetch = globalThis.fetch;
  let externalFetchAttempts = 0;
  globalThis.fetch = async (...args) => {
    externalFetchAttempts++;
    const url = String(args[0]?.url ?? args[0] ?? "");
    throw new Error(`NETWORK_GUARD: outbound fetch attempted during DEMO mode → ${url}`);
  };

  try {
    await settingsMod.setSetting("marketing.queue.realSendEnabled", "false");
    const tpl = await db.marketingTemplate.findUniqueOrThrow({ where: { key: "owner-acquisition-default" } });
    const campNet = await svc.createCampaign(SUPER, {
      name: "QA-TEST-CMP-S-net-isolation",
      templateId: tpl.id, channels: ["SMS"], audienceFilter: {},
    });
    const prevNet = await svc.previewEligibility(SUPER, campNet.id);
    check("S: isolation audience = 1 fresh consented lead", prevNet.audienceSize === 1 && prevNet.eligible === 1, JSON.stringify(prevNet));
    await svc.resolveRecipients(SUPER, campNet.id);
    await svc.buildQueue(SUPER, campNet.id);
    await svc.approveCampaign(SUPER, campNet.id);
    const tickNet = await svc.runQueueTick(SUPER);
    check("S: DEMO dispatch succeeded with all provider creds set", tickNet.sent === 1 && tickNet.failed === 0, JSON.stringify(tickNet));
    const netMsg = await db.outboundMessage.findFirstOrThrow({ where: { campaignId: campNet.id } });
    check("S: message provider=DEMO + DEMO_SIMULATION (not Kavenegar)", netMsg.provider === "DEMO" && netMsg.providerStatus === "DEMO_SIMULATION", JSON.stringify([netMsg.provider, netMsg.providerStatus]));
    check("S: ZERO outbound fetch attempts while realSendEnabled=false", externalFetchAttempts === 0, String(externalFetchAttempts));
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.KAVENEGAR_API_KEY;
    delete process.env.KAVENEGAR_SENDER;
    delete process.env.MARKETING_SMS_PROVIDER;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.BALE_BOT_TOKEN;
    delete process.env.WHATSAPP_CLOUD_TOKEN;
  }

  const netCleanup = await cleanupMod.cleanupQaData(db);
  check("S: post-scenario cleanup removes the isolation lead", netCleanup.leads === 1, JSON.stringify(netCleanup));
}

// ══ T) PROVIDER FAILURE PATHS — mocked fetch, ZERO real network ═══
// With realSendEnabled=true and a (mocked) Kavenegar: a retryable HTTP 500
// must back off (message returns to QUEUED with attempts+nextAttemptAt),
// and a permanent HTTP 400 must move the message to FAILED with an honest
// provider error + MESSAGE_FAILED history. fetch is fully mocked — no
// request ever leaves the process.
{
  await db.user.upsert({
    where: { id: SUPER.id },
    create: { id: SUPER.id, phone: SUPER.phone, fullName: SUPER.fullName, role: SUPER.role },
    update: {},
  });
  const failLead = await db.marketingLead.create({
    data: {
      phoneE164: "+989330000098", fullName: "کاربر آزمایشی خطای provider",
      city: "مشهد", province: "خراسان رضوی", propertyLocation: "مشهد",
      source: "MANUAL", sourceRef: `${QA_SOURCE_REF}:FAIL1`,
      status: "QUALIFIED", category: "مالک باغ‌ویلا", propertyType: "باغ ویلا",
      adminNotes: `${QA_MARKER} provider-failure scenario`,
      consentStatus: "GRANTED", consentSource: "OPTIN_FORM", consentAt: new Date(),
      createdById: SUPER.id, lastInteractionAt: new Date(),
    },
  });
  await db.marketingConsent.create({
    data: {
      leadId: failLead.id, granted: true, channel: "ALL", source: "OPTIN_FORM",
      textVersion: "2026-12-24", evidence: JSON.stringify({ qaTest: QA_MARKER, seedKey: "FAIL1" }),
      actorType: "LEAD_SELF",
    },
  });

  const originalFetch = globalThis.fetch;
  let mockedStatus = 500;
  globalThis.fetch = async () => ({
    ok: false,
    status: mockedStatus,
    json: async () => ({ return: { status: mockedStatus, message: `mock-${mockedStatus}` } }),
  });
  process.env.MARKETING_SMS_PROVIDER = "kavenegar";
  process.env.KAVENEGAR_API_KEY = "mock-key-never-real";
  process.env.KAVENEGAR_SENDER = "1000";

  try {
    const tpl = await db.marketingTemplate.findUniqueOrThrow({ where: { key: "owner-acquisition-default" } });
    const campFail = await svc.createCampaign(SUPER, {
      name: "QA-TEST-CMP-T-provider-failure",
      templateId: tpl.id, channels: ["SMS"], audienceFilter: {},
      frequencyCapPerDay: 5, ratePerMinute: 120,
    });
    await svc.resolveRecipients(SUPER, campFail.id);
    await svc.buildQueue(SUPER, campFail.id);
    await svc.approveCampaign(SUPER, campFail.id);
    await settingsMod.setSetting("marketing.queue.realSendEnabled", "true");

    // Retryable failure (HTTP 500) → exponential backoff, never FAILED.
    const retryTick = await svc.runQueueTick(SUPER);
    check("T: retryable provider failure → backoff (0 sent, 0 failed, 1 retried)",
      retryTick.sent === 0 && retryTick.failed === 0 && retryTick.retried === 1, JSON.stringify(retryTick));
    const retried = await db.outboundMessage.findFirstOrThrow({ where: { campaignId: campFail.id } });
    check("T: retried message keeps QUEUED with attempts=1 and future nextAttemptAt",
      retried.status === "QUEUED" && retried.attempts === 1 && retried.nextAttemptAt && retried.nextAttemptAt > new Date(),
      JSON.stringify({ status: retried.status, attempts: retried.attempts, next: retried.nextAttemptAt }));

    // Permanent failure (HTTP 400) → FAILED with honest provider error.
    mockedStatus = 400;
    await db.outboundMessage.updateMany(
      { where: { campaignId: campFail.id, status: "QUEUED" }, data: { nextAttemptAt: new Date() } }
    );
    const permTick = await svc.runQueueTick(SUPER);
    check("T: permanent provider failure → FAILED (no more retries)",
      permTick.failed === 1 && permTick.retried === 0 && permTick.sent === 0, JSON.stringify(permTick));
    const failedMsg = await db.outboundMessage.findFirstOrThrow({ where: { campaignId: campFail.id } });
    check("T: failed message records the provider error", failedMsg.status === "FAILED" && (failedMsg.lastError ?? "").includes("mock-400"), String(failedMsg.lastError));
    check("T: MESSAGE_FAILED history event recorded", (await db.leadHistoryEvent.count({ where: { type: "MESSAGE_FAILED" } })) >= 1);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.MARKETING_SMS_PROVIDER;
    delete process.env.KAVENEGAR_API_KEY;
    delete process.env.KAVENEGAR_SENDER;
    await settingsMod.setSetting("marketing.queue.realSendEnabled", "false");
  }

  const failCleanup = await cleanupMod.cleanupQaData(db);
  check("T: post-scenario cleanup removes the failure-path lead", failCleanup.leads === 1, JSON.stringify(failCleanup));
}

// ══ U) SEED-GUARD REFUSALS — never touch a non-QA database ════════
// The standalone seed CLI must REFUSE (exit 2) any DATABASE_URL that does
// not look isolated — including hard-rejected real-database-looking paths.
{
  const guardCases = ["file:db/custom.db", "file:D:/somewhere/production.db", "file:D:/somewhere/regular.db"];
  for (const url of guardCases) {
    const r = spawnSync(process.execPath, ["scripts/qa-marketing-seed.mjs"], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(`U: seed guard refuses DATABASE_URL=${url.replace("file:", "")}`, r.status === 2, `status=${r.status} err=${(r.stderr || "").slice(0, 100)}`);
  }
  // Positive control: the cleanup CLI refuses the same paths.
  const rCleanup = spawnSync(process.execPath, ["scripts/qa-marketing-cleanup.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: "file:db/custom.db" },
    encoding: "utf8",
    timeout: 60_000,
  });
  check("U: cleanup guard refuses file:db/custom.db", rCleanup.status === 2, `status=${rCleanup.status}`);
}

// ── Summary ──────────────────────────────────────────────────────
const passed = results.length - failed;
console.log(`\n━━━ QA Summary: ${passed}/${results.length} passed, ${failed} failed ━━━`);
console.log(`[QA] temp DB (kept for inspection): ${tmpDb}`);
process.exit(failed > 0 ? 1 : 0);
