/**
 * QA cleanup — removes ONLY records created by the QA marketing process.
 *
 * Identity markers (see scripts/qa-marketing-seed.mjs):
 *  - MarketingLead.sourceRef starts with "qa-test:"
 *  - MarketingLead.adminNotes contains QA_MARKER
 *  - QA templates have keys starting with "qa-"
 *  - QA campaigns are named starting with "QA-TEST-"
 *  - Seeded (non-campaign) outbound messages use dedupeKey "qa-seed:…"
 *  - QA actors have ids "qa-u-*"
 *
 * Everything else — real customer leads, real campaigns, real templates —
 * is NEVER touched. Deletion of a lead cascades to its consents, history,
 * recipients and messages (schema onDelete: Cascade).
 *
 * Run: npm run qa:marketing:cleanup   (DATABASE_URL must look isolated,
 *                                      or QA_FORCE=1)
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export async function cleanupQaData(db) {
  const report = {
    campaigns: 0, outboundMessages: 0, suppressions: 0, templates: 0,
    leads: 0, users: 0,
  };

  // 1) QA campaigns (+ their recipients & messages via cascade / explicit)
  const qaCampaigns = await db.marketingCampaign.findMany({
    where: { name: { startsWith: "QA-TEST-" } },
    select: { id: true },
  });
  for (const c of qaCampaigns) {
    await db.outboundMessage.deleteMany({ where: { campaignId: c.id } });
    await db.campaignRecipient.deleteMany({ where: { campaignId: c.id } });
    await db.marketingCampaign.delete({ where: { id: c.id } });
    report.campaigns++;
  }

  // 2) Orphan seeded outbound messages (freq-cap history)
  const seededMsgs = await db.outboundMessage.deleteMany({
    where: { dedupeKey: { startsWith: "qa-seed:" } },
  });
  report.outboundMessages += seededMsgs.count;

  // 3) Suppressions created for QA leads or seeded by QA
  const qaLeads = await db.marketingLead.findMany({
    where: {
      OR: [
        { sourceRef: { startsWith: "qa-test:" } },
        { adminNotes: { contains: "QA_TEST_" } },
      ],
    },
    select: { id: true, phoneE164: true },
  });
  const qaPhones = qaLeads.map((l) => l.phoneE164);
  for (const p of qaPhones) {
    const deleted = await db.messageSuppression.deleteMany({ where: { phoneE164: p } });
    report.suppressions += deleted.count;
  }

  // 4) QA templates
  const qaTemplates = await db.marketingTemplate.deleteMany({
    where: { key: { startsWith: "qa-" } },
  });
  report.templates += qaTemplates.count;

  // 5) QA leads (cascades: consents, history, recipients, messages)
  const deletedLeads = await db.marketingLead.deleteMany({
    where: {
      OR: [
        { sourceRef: { startsWith: "qa-test:" } },
        { adminNotes: { contains: "QA_TEST_" } },
      ],
    },
  });
  report.leads = deletedLeads.count;

  // 6) QA actor users. deleteMany never throws on a missing row, and any
  //    audit-log rows still referencing the actor cascade (or the FK was
  //    already removed with the lead cascade).
  for (const id of ["qa-u-super", "qa-u-admin", "qa-u-agent", "qa-u-cust"]) {
    const deleted = await db.user.deleteMany({ where: { id } });
    report.users += deleted.count;
  }

  return report;
}

// ── Standalone runner with isolation guard ────────────────────────
// NOTE: compared by FILENAME (not import.meta.url) so that esbuild-bundled
// test suites importing this module never trigger the standalone runner.
const isStandaloneRun = process.argv[1] && path.basename(process.argv[1]) === "qa-marketing-cleanup.mjs";
if (isStandaloneRun) {
  const url = process.env.DATABASE_URL ?? "";
  // Hard reject: paths that look like the real database are NEVER touched,
  // not even with QA_FORCE=1.
  if (/custom|prod/i.test(url)) {
    console.error("⛔ رد شد: این مسیر شبیه دیتابیس واقعی است (custom/prod)؛ پاک‌سازی فقط روی دیتابیس ایزوله مجاز است");
    process.exit(2);
  }
  const isolated = /qa|test|tmp/i.test(url);
  if (!url || (!isolated && process.env.QA_FORCE !== "1")) {
    console.error("⛔ رد شد: DATABASE_URL ایزوله نیست (باید شامل qa/test/tmp باشد یا QA_FORCE=1)");
    process.exit(2);
  }
  const { db } = await import("../src/lib/db.ts");
  const report = await cleanupQaData(db);
  console.log("[QA-CLEANUP] removed:", JSON.stringify(report));
  await db.$disconnect?.();
}
