#!/usr/bin/env node
/**
 * QA seed CLI — populates an ISOLATED QA SQLite database with the marketing
 * test dataset (see scripts/qa-marketing-dataset.mjs).
 *
 * Usage:
 *   DATABASE_URL="file:<absolute path containing 'qa'>.db" node scripts/qa-marketing-seed.mjs [--cleanup-first]
 *
 * Refuses to run unless DATABASE_URL is a file: URL whose path contains
 * "qa" (and never contains custom/prod). Run `npx prisma db push` first.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

function guardDatabaseUrl() {
  const url = process.env.DATABASE_URL?.trim() ?? "";
  if (!url.startsWith("file:")) {
    console.error("✗ DATABASE_URL must be a SQLite file: URL (got something else).");
    process.exit(2);
  }
  const p = url.slice(5).toLowerCase();
  if (!p.includes("qa")) {
    console.error("✗ ایزوله‌سازی تضمین نشد: مسیر DATABASE_URL باید شامل «qa» باشد (مثلاً db/qa-marketing.db).");
    process.exit(2);
  }
  if (p.includes("custom") || p.includes("prod") || p.includes("production")) {
    console.error("✗ این مسیر شبیه دیتابیس واقعی است؛ seed فقط روی دیتابیس QA مجاز است.");
    process.exit(2);
  }
}

// Providers must never be reachable from a QA run.
for (const k of ["KAVENEGAR_API_KEY", "KAVENEGAR_SENDER", "WHATSAPP_CLOUD_TOKEN", "WHATSAPP_CLOUD_PHONE_ID"]) delete process.env[k];
process.env.MARKETING_SMS_PROVIDER = "";
process.env.MARKETING_QUEUE_DISABLED = process.env.MARKETING_QUEUE_DISABLED ?? "1"; // no background ticker during seeding

guardDatabaseUrl();

const { PrismaClient } = await import("@prisma/client");
const dataset = await import("./qa-marketing-dataset.mjs");

const dbPath = process.env.DATABASE_URL.slice(5);
const db = new PrismaClient({ datasourceUrl: "file:" + path.resolve(dbPath).split(path.sep).join("/") });

const cleanupFirst = process.argv.includes("--cleanup-first");
try {
  await db.$connect();
  if (cleanupFirst) await dataset.cleanupQaMarketingData(db, (m) => console.log("  " + m));
  const t0 = Date.now();
  const { specs } = await dataset.seedQaMarketingDataset(db, (m) => console.log("  " + m));
  const [leads, consents, suppressions, campaigns, messages, templates] = await Promise.all([
    db.marketingLead.count({ where: { adminNotes: { contains: dataset.QA_MARKER } } }),
    db.marketingConsent.count({ where: { evidence: { contains: dataset.QA_MARKER } } }),
    db.messageSuppression.count({ where: { detail: { contains: dataset.QA_MARKER } } }),
    db.marketingCampaign.count({ where: { id: { startsWith: "qa-campaign-" } } }),
    db.outboundMessage.count({ where: { OR: [{ bodySnapshot: { contains: dataset.QA_MARKER } }, { dedupeKey: { contains: "qa-campaign-" } }, { dedupeKey: { startsWith: "qa-freqcap:" } }] } }),
    db.marketingTemplate.count({ where: { key: { startsWith: dataset.QA_TPL_KEY_PREFIX } } }),
  ]);
  console.log(`\n✓ Seed complete in ${Date.now() - t0}ms`);
  console.log(`  leads=${leads} consents=${consents} suppressions=${suppressions} campaigns=${campaigns} messages=${messages} templates=${templates}`);
  console.log(`  expected leads: ${specs.length}`);
} finally {
  await db.$disconnect();
}
