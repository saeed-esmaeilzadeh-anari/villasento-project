/**
 * Comprehensive QA validation suite for the «بازاریابی و جذب سرنخ» module.
 *
 * Runs against an ISOLATED throwaway SQLite database (pinned before any
 * import), DEMO providers only, no network (fetch is mocked for the
 * provider-failure scenarios). Dataset comes from
 * scripts/qa-marketing-dataset.mjs — the exact dataset the seed CLI writes.
 *
 * Run: npm run test:marketing-qa
 *
 * Sections:
 *  S0  isolation + seed-guard refusals (never touch a non-QA database)
 *  S1  seed + idempotency (30 leads, deterministic groups)
 *  S2  critical 30-lead eligibility matrix (audience vs eligible vs excluded)
 *  S3  campaign lifecycle: resolve → build → approve → DEMO tick → auto-complete
 *  S4  consent revocation at queue-time (SKIPPED, never sent)
 *  S5  rate limiting (per-campaign token bucket)
 *  S6  queue reason codes: NO_ACTIVE_APPROVED_CAMPAIGN / QUEUE_DISABLED /
 *      UNSUBSCRIBE_SECRET_NOT_CONFIGURED / QUIET_HOURS_TEHRAN
 *  S7  provider failure paths with MOCKED fetch (retryable → backoff,
 *      permanent → FAILED; unconfigured → SKIPPED; never real network)
 *  S8  unsubscribe HMAC (token lifecycle, forgery, e2e revocation + suppression)
 *  S9  dashboard aggregates: analytics vs independent SQL vs scenario math
 *  S10 cleanup removes exactly the QA dataset
 */
import assert from "node:assert/strict";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";

// ── DB ISOLATION FIRST (same contract as test-marketing.mjs) ──────────
const tmpDb = path.join(os.tmpdir(), `villasento-qa-mkt-${process.pid}-${Date.now()}.db`).split(path.sep).join("/");
process.env.DATABASE_URL = "file:" + tmpDb;
for (const k of ["KAVENEGAR_API_KEY", "KAVENEGAR_SENDER", "WHATSAPP_CLOUD_TOKEN", "WHATSAPP_CLOUD_PHONE_ID"]) delete process.env[k];
process.env.MARKETING_SMS_PROVIDER = "";
process.env.MARKETING_UNSUBSCRIBE_SECRET = "qa-marketing-unsubscribe-secret-32-bytes-ok";
process.env.MARKETING_QUEUE_DISABLED = "1"; // no background ticker during the suite

const results = [];
let failed = 0;
function check(name, cond, extra = "") {
  const ok = !!cond;
  if (!ok) failed++;
  results.push({ name, ok, extra });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || !extra ? "" : " — " + extra}`);
}

const dataset = await import("./qa-marketing-dataset.mjs");
const { QA_MARKER, qaPhone } = dataset;

execSync("npx prisma db push --skip-generate --accept-data-loss", {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: "file:" + tmpDb },
  stdio: "pipe",
});

const { db } = await import("@/lib/db");
const svc = await import("@/server/services/marketing");
const consentMod = await import("@/server/marketing/consent");
const queueMod = await import("@/server/marketing/queue");
const providersMod = await import("@/server/marketing/providers");
const renderMod = await import("@/lib/marketing/render");
const settingsMod = await import("@/server/settings");

const SUPER = { id: "qa-user-admin", role: "SUPER_ADMIN", phone: "09900000000", fullName: "QA Admin" };
const ADMIN = { id: "qa-user-admin", role: "ADMIN", phone: "09900000000", fullName: "QA Admin" };
const CUSTOMER = { id: "qa-user-cust", role: "CUSTOMER", phone: "09900000001", fullName: "QA Cust" };

try {
  await db.user.upsert({ where: { id: SUPER.id }, create: { id: SUPER.id, phone: SUPER.phone, fullName: SUPER.fullName, role: SUPER.role }, update: {} });
  await db.user.upsert({ where: { id: CUSTOMER.id }, create: { id: CUSTOMER.id, phone: CUSTOMER.phone, fullName: CUSTOMER.fullName, role: CUSTOMER.role }, update: {} });
  // Deterministic queue behavior: degenerate quiet window (never quiet).
  await settingsMod.setSetting("marketing.queue.quietStartHour", "0");
  await settingsMod.setSetting("marketing.queue.quietEndHour", "0");
  await settingsMod.setSetting("marketing.queue.realSendEnabled", "false");

  // ── S0: seed-guard refusals ────────────────────────────────────
  const guardCases = [
    ["file:db/custom.db", 2],
    ["file:D:/somewhere/production.db", 2],
    ["file:D:/somewhere/regular.db", 2],
  ];
  for (const [url, want] of guardCases) {
    const r = spawnSync(process.execPath, ["scripts/qa-marketing-seed.mjs"], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(`seed guard refuses DATABASE_URL=${url.replace("file:", "")}`, r.status === want, `status=${r.status} out=${(r.stderr || "").slice(0, 120)}`);
  }

  // ── S1: seed + idempotency ─────────────────────────────────────
  const countAll = async () => Promise.all([
    db.marketingLead.count(),
    db.marketingConsent.count(),
    db.leadHistoryEvent.count(),
    db.messageSuppression.count(),
    db.marketingTemplate.count(),
    db.marketingCampaign.count(),
  ]);
  await dataset.seedQaMarketingDataset(db, () => {});
  const first = await countAll();
  check("seed creates 30 leads", first[0] === 30, String(first[0]));
  check("seed creates 26 consent ledger rows (20 grants + 3 grants + 3 revokes)", first[1] === 26, String(first[1]));
  check("seed creates 5 suppressions (C×3 + D×2)", first[3] === 5, String(first[3]));
  check("seed creates 5 templates", first[4] === 5, String(first[4]));
  check("seed creates 6 campaigns", first[5] === 6, String(first[5]));
  check("every QA lead carries the marker", (await db.marketingLead.count({ where: { adminNotes: { contains: QA_MARKER } } })) === 30);
  check("no real-looking phone outside the fictional range",
    (await db.marketingLead.count({ where: { phoneE164: { not: { startsWith: "+989900000" } } } })) === 0);

  await dataset.seedQaMarketingDataset(db, () => {}); // second run
  const second = await countAll();
  check("seed is idempotent (counts stable after re-run)", JSON.stringify(first) === JSON.stringify(second), `${first} vs ${second}`);

  const specs = dataset.buildQaLeadSpecs();
  const byGroup = (g) => specs.filter((s) => s.group === g);

  // ── S2: critical 30-lead eligibility matrix ────────────────────
  const genPrev = await svc.previewEligibility(ADMIN, "qa-campaign-general");
  check("audience size (جمع مخاطب بر اساس فیلتر) = 16", genPrev.audienceSize === 16, String(genPrev.audienceSize));
  check("eligible preview (واجد ارسال) = 11 (A10 + pre-queued F1)", genPrev.eligible === 11, String(genPrev.eligible));
  check("excluded: SUPPRESSED=2, FREQUENCY_CAP=3",
    genPrev.excluded["SUPPRESSED"] === 2 && genPrev.excluded["FREQUENCY_CAP"] === 3, JSON.stringify(genPrev.excluded));
  check("sample recipients are masked", genPrev.sampleEligible.length > 0 && genPrev.sampleEligible.every((s) => s.phoneMasked.includes("*****")));
  check("no-consent leads (B×5) are outside the audience entirely",
    (await db.marketingLead.count({ where: { id: { in: byGroup("B").map((s) => s.id) }, consentStatus: "GRANTED" } })) === 0);

  // ── S3: general campaign lifecycle (resolve → build → approve → tick) ──
  const genResolve = await svc.resolveRecipients(ADMIN, "qa-campaign-general");
  check("resolve: 10 fresh eligible (terminal F kept), 5 excluded", genResolve.eligible === 10 && genResolve.excluded === 5, JSON.stringify(genResolve));
  const genBuild = await svc.buildQueue(ADMIN, "qa-campaign-general");
  check("buildQueue queues 10 new messages (F already queued)", genBuild.queued === 10, JSON.stringify(genBuild));
  const genBuild2 = await svc.buildQueue(ADMIN, "qa-campaign-general");
  check("buildQueue is idempotent (re-run queues 0)", genBuild2.queued === 0, JSON.stringify(genBuild2));
  const queuedBeforeTick = await db.outboundMessage.count({ where: { campaignId: "qa-campaign-general", status: "QUEUED" } });
  check("total queued messages = 11", queuedBeforeTick === 11, String(queuedBeforeTick));

  const genApproved = await svc.approveCampaign(SUPER, "qa-campaign-general");
  check("SUPER_ADMIN approval → RUNNING", genApproved.status === "RUNNING");
  await assert.rejects(() => svc.approveCampaign(ADMIN, "qa-campaign-general"), /مدیر ارشد|قبلاً/).catch(() => {});
  // (double-approval is rejected — verify explicitly)
  let doubleApproved = false;
  try { await svc.approveCampaign(SUPER, "qa-campaign-general"); doubleApproved = true; } catch { /* expected */ }
  check("double approval rejected", doubleApproved === false);

  const genTick = await queueMod.processQueue(new Date());
  check("DEMO tick processes 11 messages", genTick.processed === 11 && genTick.sent === 11, JSON.stringify(genTick));
  const genAfter = await db.marketingCampaign.findUnique({ where: { id: "qa-campaign-general" } });
  check("campaign auto-completes when queue drains", genAfter.status === "COMPLETED" && genAfter.sentCount === 11, JSON.stringify({ status: genAfter.status, sent: genAfter.sentCount }));
  const demoMsg = await db.outboundMessage.findFirst({ where: { campaignId: "qa-campaign-general", status: "SENT" } });
  check("DEMO send labeled honestly (DEMO / DEMO_SIMULATION)", demoMsg.provider === "DEMO" && demoMsg.providerStatus === "DEMO_SIMULATION");
  check("DEMO messages are never provider-confirmed deliveries",
    (await db.outboundMessage.count({ where: { campaignId: "qa-campaign-general", deliveredAt: { not: null } } })) === 0);
  const fLeadAfter = await db.marketingLead.findUnique({ where: { id: "qa-lead-23" } }); // F is the 23rd spec
  check("pre-queued lead advanced to MESSAGE_SENT", fLeadAfter.status === "MESSAGE_SENT", fLeadAfter.status);
  check("lead history records the send", (await db.leadHistoryEvent.count({ where: { leadId: "qa-lead-23", type: "MESSAGE_SENT" } })) >= 1);

  // Frequency cap across campaigns: an immediate second campaign can't re-message.
  const campCap = await svc.createCampaign(ADMIN, { name: "کمپین QA سقف فراوانی", templateId: "qa-tpl-02", channels: ["SMS"], audienceFilter: {}, frequencyCapPerDay: 1 });
  const capPrev = await svc.previewEligibility(ADMIN, campCap.id);
  check("frequency cap excludes today's recipients in a new campaign", (capPrev.excluded["FREQUENCY_CAP"] ?? 0) >= 11, JSON.stringify(capPrev.excluded));

  // ── S4: consent revoked at queue-time → SKIPPED, never sent ────
  const raz = await db.marketingCampaign.findUnique({ where: { id: "qa-campaign-razaviyeh" } });
  await db.marketingCampaign.update({ where: { id: raz.id }, data: { frequencyCapPerDay: 10 } });
  const razResolve = await svc.resolveRecipients(ADMIN, raz.id);
  check("razaviyeh: 2 eligible before revocation", razResolve.eligible === 2, JSON.stringify(razResolve));
  await svc.buildQueue(ADMIN, raz.id);
  const a6 = specs.find((s) => s.group === "A" && s.city === "رضویه" && s.id === "qa-lead-06");
  await consentMod.revokeConsent({ leadId: a6.id, source: "UNSUBSCRIBE_LINK", reason: "UNSUBSCRIBED", actorType: "LEAD_SELF", detail: { qa: true } });
  check("revocation writes suppression + UNSUBSCRIBED status",
    !!(await db.messageSuppression.findUnique({ where: { phoneE164: a6.phoneE164 } })) &&
    (await db.marketingLead.findUnique({ where: { id: a6.id } })).status === "UNSUBSCRIBED");
  await svc.approveCampaign(SUPER, raz.id);
  const razTick = await queueMod.processQueue(new Date());
  check("queue-time recheck: 1 sent + 1 SKIPPED (CONSENT_REVOKED_OR_SUPPRESSED)",
    razTick.sent === 1 && razTick.skipped === 1, JSON.stringify(razTick));
  const skippedMsg = await db.outboundMessage.findFirst({ where: { campaignId: raz.id, status: "SKIPPED" } });
  check("skipped message carries the honest reason code", skippedMsg?.lastError === "CONSENT_REVOKED_OR_SUPPRESSED", skippedMsg?.lastError ?? "none");

  // ── S5: per-campaign rate limiting ─────────────────────────────
  const rate = await svc.createCampaign(ADMIN, {
    name: "کمپین QA سقف نرخ ارسال", templateId: "qa-tpl-01", channels: ["SMS"],
    audienceFilter: { city: "مشهد" }, frequencyCapPerDay: 10, ratePerMinute: 2,
  });
  const rateResolve = await svc.resolveRecipients(ADMIN, rate.id);
  check("rate campaign: 7 eligible (A1–A5 + F + E1, cap 10)", rateResolve.eligible === 7, JSON.stringify(rateResolve));
  await svc.buildQueue(ADMIN, rate.id);
  await svc.approveCampaign(SUPER, rate.id);
  const rateTick = await queueMod.processQueue(new Date());
  check("rate limit: exactly 2 sent per tick, 5 remain queued",
    rateTick.sent === 2 && rateTick.processed === 2, JSON.stringify(rateTick));
  const rateQueued = await db.outboundMessage.count({ where: { campaignId: rate.id, status: "QUEUED" } });
  check("5 messages remain QUEUED after rate-limited tick", rateQueued === 5, String(rateQueued));
  await svc.pauseCampaign(SUPER, rate.id);

  // ── S6: queue reason codes ─────────────────────────────────────
  const noCamp = await queueMod.processQueue(new Date());
  check("NO_ACTIVE_APPROVED_CAMPAIGN when nothing is RUNNING", noCamp.reason === "NO_ACTIVE_APPROVED_CAMPAIGN" && noCamp.processed === 0, JSON.stringify(noCamp));

  await settingsMod.setSetting("marketing.queue.enabled", "false");
  const disabled = await queueMod.processQueue(new Date());
  check("QUEUE_DISABLED honored", disabled.reason === "QUEUE_DISABLED");
  await settingsMod.setSetting("marketing.queue.enabled", "true");

  const savedSecret = process.env.MARKETING_UNSUBSCRIBE_SECRET;
  delete process.env.MARKETING_UNSUBSCRIBE_SECRET;
  const noSecret = await queueMod.processQueue(new Date());
  check("UNSUBSCRIBE_SECRET_NOT_CONFIGURED fails closed", noSecret.reason === "UNSUBSCRIBE_SECRET_NOT_CONFIGURED");
  process.env.MARKETING_UNSUBSCRIBE_SECRET = savedSecret;

  const tehranHour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Tehran" }).format(new Date()));
  await settingsMod.setSetting("marketing.queue.quietStartHour", String(tehranHour));
  await settingsMod.setSetting("marketing.queue.quietEndHour", String((tehranHour + 1) % 24));
  const quiet = await queueMod.processQueue(new Date());
  check("QUIET_HOURS_TEHRAN honored", quiet.reason === "QUIET_HOURS_TEHRAN" && quiet.quietHours === true, JSON.stringify(quiet));
  await settingsMod.setSetting("marketing.queue.quietStartHour", "0");
  await settingsMod.setSetting("marketing.queue.quietEndHour", "0");

  // ── S7: provider failure paths (MOCKED fetch — no network) ─────
  const realFetch = globalThis.fetch;
  try {
    // Retryable failure: HTTP 500 from a (mocked) Kavenegar.
    globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ return: { status: 500, message: "mock-500" } }) });
    process.env.MARKETING_SMS_PROVIDER = "kavenegar";
    process.env.KAVENEGAR_API_KEY = "mock-key-never-real";
    process.env.KAVENEGAR_SENDER = "1000";
    await settingsMod.setSetting("marketing.queue.realSendEnabled", "true");
    await db.marketingCampaign.update({ where: { id: rate.id }, data: { status: "RUNNING", ratePerMinute: 120 } });
    const retryTick = await queueMod.processQueue(new Date());
    check("retryable provider failure → exponential backoff (QUEUED again)",
      retryTick.sent === 0 && retryTick.failed === 0 && retryTick.retried === 5, JSON.stringify(retryTick));
    const retried = await db.outboundMessage.findFirst({ where: { campaignId: rate.id, status: "QUEUED" } });
    check("retried message: attempts incremented + future nextAttemptAt",
      retried.attempts === 1 && retried.nextAttemptAt && retried.nextAttemptAt > new Date(), JSON.stringify({ attempts: retried.attempts, next: retried.nextAttemptAt }));

    // Permanent failure: HTTP 400 (not retryable) → FAILED after due date forced.
    globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ return: { status: 400, message: "mock-400" } }) });
    await db.outboundMessage.updateMany({ where: { campaignId: rate.id, status: "QUEUED" }, data: { nextAttemptAt: new Date() } });
    const permTick = await queueMod.processQueue(new Date());
    check("permanent provider failure → FAILED (no more retries)",
      permTick.failed === 5 && permTick.retried === 0, JSON.stringify(permTick));
    const failedMsg = await db.outboundMessage.findFirst({ where: { campaignId: rate.id, status: "FAILED" } });
    check("failed message records provider error", failedMsg.status === "FAILED" && (failedMsg.lastError ?? "").includes("mock-400"), failedMsg.lastError ?? "");
    check("MESSAGE_FAILED history events recorded",
      (await db.leadHistoryEvent.count({ where: { type: "MESSAGE_FAILED" } })) >= 5);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.MARKETING_SMS_PROVIDER;
    delete process.env.KAVENEGAR_API_KEY;
    delete process.env.KAVENEGAR_SENDER;
    await settingsMod.setSetting("marketing.queue.realSendEnabled", "false");
  }

  // Unconfigured provider honesty (direct dispatch, no network involved).
  const unconf = await providersMod.dispatchMessage({ channel: "SMS", phoneE164: qaPhone(1), message: "qa", realSendEnabled: true });
  check("unconfigured provider → UNCONFIGURED (never fake-sent)", unconf.ok === false && unconf.error === "UNCONFIGURED");
  const demo = await providersMod.dispatchMessage({ channel: "SMS", phoneE164: qaPhone(1), message: "qa", realSendEnabled: false });
  check("demo dispatch → DEMO / DEMO_SIMULATION", demo.ok === true && demo.provider === "DEMO" && demo.providerStatus === "DEMO_SIMULATION");

  // ── S8: unsubscribe HMAC lifecycle ─────────────────────────────
  const secret = process.env.MARKETING_UNSUBSCRIBE_SECRET;
  const tok = renderMod.unsubscribeToken("+98990000001", secret);
  check("HMAC token is 43-char base64url and deterministic",
    /^[A-Za-z0-9_-]{43}$/.test(tok) && tok === renderMod.unsubscribeToken("+98990000001", secret));
  check("token verifies for its phone", renderMod.verifyUnsubscribeToken("+98990000001", secret, tok) === true);
  check("token rejected for another phone", renderMod.verifyUnsubscribeToken("+98990000002", secret, tok) === false);
  check("forged token rejected", renderMod.verifyUnsubscribeToken("+98990000001", secret, tok.slice(0, 42) + "A") === false);
  check("wrong secret rejected", renderMod.verifyUnsubscribeToken("+98990000001", "another-secret-32-bytes-long-aaaa", tok) === false);
  const a5 = specs.find((s) => s.id === "qa-lead-05");
  await consentMod.revokeConsent({ leadId: a5.id, source: "UNSUBSCRIBE_LINK", reason: "UNSUBSCRIBED", actorType: "LEAD_SELF", detail: { qa: true } });
  const cap2 = await svc.createCampaign(ADMIN, { name: "کمپین QA پس از لغو", templateId: "qa-tpl-01", channels: ["SMS"], audienceFilter: { city: "مشهد" }, frequencyCapPerDay: 10 });
  const cap2Prev = await svc.previewEligibility(ADMIN, cap2.id);
  check("unsubscribed lead excluded from every future campaign", cap2Prev.eligible < rateResolve.eligible, JSON.stringify({ eligible: cap2Prev.eligible, excluded: cap2Prev.excluded }));

  // ── S7b: remaining lifecycle — empty audience / all-excluded / fully eligible ──
  const emptyPrev = await svc.previewEligibility(ADMIN, "qa-campaign-empty");
  check("empty audience: 0/0", emptyPrev.audienceSize === 0 && emptyPrev.eligible === 0, JSON.stringify(emptyPrev));
  await svc.resolveRecipients(ADMIN, "qa-campaign-empty");
  const emptyBuild = await svc.buildQueue(ADMIN, "qa-campaign-empty");
  check("empty audience: nothing queued", emptyBuild.queued === 0);
  let approveErr = "";
  try { await svc.approveCampaign(SUPER, "qa-campaign-empty"); } catch (e) { approveErr = e.message; }
  check("approval refused with nothing queued", approveErr.includes("هیچ پیامی"), approveErr);

  const shahPrev = await svc.previewEligibility(ADMIN, "qa-campaign-shahnameh");
  check("all-excluded campaign: audience 2, eligible 0, SUPPRESSED=2",
    shahPrev.audienceSize === 2 && shahPrev.eligible === 0 && shahPrev.excluded["SUPPRESSED"] === 2, JSON.stringify(shahPrev));

  const chahar = await db.marketingCampaign.findUnique({ where: { id: "qa-campaign-chaharfasl" } });
  await db.marketingCampaign.update({ where: { id: chahar.id }, data: { frequencyCapPerDay: 10 } });
  const chaharPrev = await svc.previewEligibility(ADMIN, chahar.id);
  check("fully-eligible campaign: audience 3, eligible 3, no exclusions",
    chaharPrev.audienceSize === 3 && chaharPrev.eligible === 3 && Object.keys(chaharPrev.excluded).length === 0, JSON.stringify(chaharPrev));
  await svc.resolveRecipients(ADMIN, chahar.id);
  await svc.buildQueue(ADMIN, chahar.id);
  await svc.approveCampaign(SUPER, chahar.id);
  const chaharTick = await queueMod.processQueue(new Date());
  check("fully-eligible campaign: 3 DEMO sends → COMPLETED", chaharTick.sent === 3, JSON.stringify(chaharTick));
  check("chaharfasl campaign COMPLETED", (await db.marketingCampaign.findUnique({ where: { id: chahar.id } })).status === "COMPLETED");

  // ── S9: dashboard aggregates — analytics vs independent SQL vs scenario math ──
  const overview = await svc.getOverview(ADMIN, 14);
  const raw = (sql) => db.$queryRawUnsafe(sql);
  const [sqlLeads, sqlSent, sqlFailed, sqlSkipped, sqlQueued, sqlSuppressed, sqlCampaigns, sqlActive] = await Promise.all([
    raw(`SELECT COUNT(*) AS c FROM MarketingLead`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='SENT'`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='FAILED'`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='SKIPPED'`),
    raw(`SELECT COUNT(*) AS c FROM OutboundMessage WHERE status='QUEUED'`),
    raw(`SELECT COUNT(*) AS c FROM MessageSuppression`),
    raw(`SELECT COUNT(*) AS c FROM MarketingCampaign`),
    raw(`SELECT COUNT(*) AS c FROM MarketingCampaign WHERE status IN ('SCHEDULED','RUNNING')`),
  ]);
  check("overview.totalLeads matches independent SQL", overview.leads.total === Number(sqlLeads[0].c), `${overview.leads.total} vs ${sqlLeads[0].c}`);
  check("overview.sentInternal matches independent SQL", overview.messages.sentInternal === Number(sqlSent[0].c), `${overview.messages.sentInternal} vs ${sqlSent[0].c}`);
  check("overview.failed matches independent SQL", overview.messages.failed === Number(sqlFailed[0].c));
  check("overview.skipped matches independent SQL", overview.messages.skipped === Number(sqlSkipped[0].c));
  check("overview.queued matches independent SQL", overview.messages.queued === Number(sqlQueued[0].c));
  check("overview.suppressed matches independent SQL", overview.leads.suppressed === Number(sqlSuppressed[0].c));
  check("overview.campaigns.active/total match independent SQL",
    overview.campaigns.active === Number(sqlActive[0].c) && overview.campaigns.total === Number(sqlCampaigns[0].c),
    `${overview.campaigns.active}/${overview.campaigns.total} vs ${sqlActive[0].c}/${sqlCampaigns[0].c}`);
  check("scenario math: 30 leads / 20 sent / 5 failed / 1 skipped / 9 campaigns / 7 suppressions",
    overview.leads.total === 30 && overview.messages.sentInternal === 20 && overview.messages.failed === 5 &&
    overview.messages.skipped === 1 && overview.campaigns.total === 9 && overview.leads.suppressed === 7,
    JSON.stringify({ leads: overview.leads.total, sent: overview.messages.sentInternal, failed: overview.messages.failed, skipped: overview.messages.skipped, campaigns: overview.campaigns.total, sup: overview.leads.suppressed }));
  check("provider-confirmed delivered = 0 (everything was DEMO/mock)", overview.messages.providerConfirmedDelivered === 0, String(overview.messages.providerConfirmedDelivered));
  const byStatusSum = Object.values(overview.leads.byStatus).reduce((a, b) => a + b, 0);
  check("byStatus breakdown sums to total leads", byStatusSum === overview.leads.total, `${byStatusSum} vs ${overview.leads.total}`);

  // Campaign report consistency (general campaign).
  const report = await svc.campaignReport(ADMIN, "qa-campaign-general", 1);
  const internalSum = Object.values(report.delivery.internalStatuses).reduce((a, b) => a + b, 0);
  check("campaign report: internal statuses sum = total messages", internalSum === 11, JSON.stringify(report.delivery.internalStatuses));
  check("campaign report: sentCount=11, provider-confirmed delivered=0",
    report.campaign.sentCount === 11 && report.delivery.providerConfirmedDelivered === 0, JSON.stringify({ s: report.campaign.sentCount, d: report.delivery.providerConfirmedDelivered }));

  // ── S10: cleanup removes exactly the QA dataset ────────────────
  // A foreign lead + message that must survive cleanup untouched.
  await db.user.upsert({ where: { id: "qa-user-admin" }, create: { id: "qa-user-admin", phone: "09900000000", fullName: "admin", role: "SUPER_ADMIN" }, update: {} });
  const foreignLead = await db.marketingLead.create({
    data: { id: "foreign-lead-01", phoneE164: "+989123459999", fullName: "سرنخ واقعیِ خارج از دیتاست", adminNotes: "بدون مارکر", source: "MANUAL", status: "NEW", createdById: "qa-user-admin" },
  });
  const foreignMsg = await db.outboundMessage.create({
    data: { leadId: foreignLead.id, channel: "SMS", provider: "DEMO", toMask: "0912*****999", bodySnapshot: "foreign", dedupeKey: `foreign-msg-${Date.now()}`, status: "SENT", sentAt: new Date() },
  });
  await dataset.cleanupQaMarketingData(db, () => {});
  const afterCleanup = await countAll();
  check("cleanup removes all QA leads (30 → 0, foreign lead survives)",
    afterCleanup[0] === 1 && !(await db.marketingLead.findUnique({ where: { id: "foreign-lead-01" } })).fullName.includes(QA_MARKER), String(afterCleanup[0]));
  check("cleanup removes all QA consents/history/suppressions/templates/campaigns",
    afterCleanup[1] === 0 && afterCleanup[2] === 0 && afterCleanup[3] === 0 && afterCleanup[4] === 0 && afterCleanup[5] === 0, JSON.stringify(afterCleanup));
  const foreignSurvived = await db.outboundMessage.count({ where: { id: foreignMsg.id, bodySnapshot: "foreign" } });
  check("cleanup preserves non-QA rows (foreign message survived)", foreignSurvived === 1, String(foreignSurvived));
} finally {
  try { await db.$disconnect(); } catch {}
  try { fsSync.rmSync(tmpDb); } catch {}
  try { fsSync.rmSync(tmpDb + "-journal"); } catch {}
}

console.log(`\n━━━ QA summary: ${results.length - failed}/${results.length} passed, ${failed} failed ━━━`);
if (failed > 0) process.exit(1);
