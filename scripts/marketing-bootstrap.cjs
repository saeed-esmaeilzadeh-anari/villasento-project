#!/usr/bin/env node
"use strict";

/**
 * Additive SQLite bootstrap for Smart Lead CRM.
 *
 * Creates only the nine marketing tables and their indexes. It never alters
 * existing tables or rows. A pre-migration backup is required when the
 * database already exists and one or more CRM tables are missing.
 *
 * The function accepts an absolute database path from production-bootstrap
 * during cPanel startup; otherwise it resolves DATABASE_URL from the runtime
 * environment or the app's .env files.
 */

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const MARKETING_TABLES_SQL = [
  `CREATE TABLE IF NOT EXISTS "MarketingLead" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "phoneE164" TEXT NOT NULL,
    "fullName" TEXT,
    "city" TEXT,
    "province" TEXT,
    "propertyType" TEXT,
    "propertyLocation" TEXT,
    "listingUrl" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "sourceRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "category" TEXT,
    "adminNotes" TEXT,
    "consentStatus" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "consentSource" TEXT,
    "consentAt" DATETIME,
    "consentVersion" TEXT,
    "lastInteractionAt" DATETIME,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "MarketingConsent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "leadId" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'ALL',
    "source" TEXT NOT NULL,
    "textVersion" TEXT NOT NULL DEFAULT '2026-12-24',
    "evidence" TEXT NOT NULL DEFAULT '{}',
    "actorType" TEXT NOT NULL DEFAULT 'LEAD_SELF',
    "actorId" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MarketingConsent_leadId_fkey"
      FOREIGN KEY ("leadId") REFERENCES "MarketingLead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "LeadHistoryEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "leadId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '{}',
    "actorId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeadHistoryEvent_leadId_fkey"
      FOREIGN KEY ("leadId") REFERENCES "MarketingLead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "MarketingTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'ALL',
    "placeholders" TEXT NOT NULL DEFAULT '[]',
    "unsubscribeFooter" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT 1,
    "isDefault" BOOLEAN NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "MarketingCampaign" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "channels" TEXT NOT NULL DEFAULT '["SMS"]',
    "audienceFilter" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" DATETIME,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "quietHoursEnabled" BOOLEAN NOT NULL DEFAULT 1,
    "ratePerMinute" INTEGER NOT NULL DEFAULT 20,
    "frequencyCapPerDay" INTEGER NOT NULL DEFAULT 1,
    "eligibleCount" INTEGER NOT NULL DEFAULT 0,
    "excludedCount" INTEGER NOT NULL DEFAULT 0,
    "queuedCount" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "repliedCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MarketingCampaign_templateId_fkey"
      FOREIGN KEY ("templateId") REFERENCES "MarketingTemplate" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "CampaignRecipient" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "excludeReason" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "queuedAt" DATETIME,
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CampaignRecipient_campaignId_fkey"
      FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CampaignRecipient_leadId_fkey"
      FOREIGN KEY ("leadId") REFERENCES "MarketingLead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "OutboundMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT,
    "recipientId" TEXT,
    "leadId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "toMask" TEXT NOT NULL,
    "bodySnapshot" TEXT NOT NULL,
    "templateId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "nextAttemptAt" DATETIME,
    "lastError" TEXT,
    "providerMessageId" TEXT,
    "providerStatus" TEXT,
    "deliveredAt" DATETIME,
    "repliedAt" DATETIME,
    "dedupeKey" TEXT NOT NULL,
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OutboundMessage_campaignId_fkey"
      FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "OutboundMessage_leadId_fkey"
      FOREIGN KEY ("leadId") REFERENCES "MarketingLead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "MessageSuppression" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "phoneE164" TEXT NOT NULL,
    "leadId" TEXT,
    "reason" TEXT NOT NULL DEFAULT 'UNSUBSCRIBED',
    "channel" TEXT NOT NULL DEFAULT 'ALL',
    "source" TEXT NOT NULL,
    "actorId" TEXT,
    "detail" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS "LeadOpportunity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourcePlatform" TEXT NOT NULL DEFAULT 'DIVAR',
    "sourceKind" TEXT NOT NULL DEFAULT 'MANUAL',
    "externalUrl" TEXT NOT NULL,
    "title" TEXT,
    "city" TEXT,
    "district" TEXT,
    "propertyType" TEXT,
    "category" TEXT,
    "priceRaw" TEXT,
    "metaJson" TEXT NOT NULL DEFAULT '{}',
    "matchedKeywords" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "promotedLeadId" TEXT,
    "reviewedById" TEXT,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
];

const MARKETING_INDEXES_SQL = [
  'CREATE UNIQUE INDEX IF NOT EXISTS "MarketingLead_phoneE164_key" ON "MarketingLead" ("phoneE164")',
  'CREATE INDEX IF NOT EXISTS "MarketingLead_status_idx" ON "MarketingLead" ("status")',
  'CREATE INDEX IF NOT EXISTS "MarketingLead_source_idx" ON "MarketingLead" ("source")',
  'CREATE INDEX IF NOT EXISTS "MarketingLead_city_idx" ON "MarketingLead" ("city")',
  'CREATE INDEX IF NOT EXISTS "MarketingLead_createdAt_idx" ON "MarketingLead" ("createdAt")',
  'CREATE INDEX IF NOT EXISTS "MarketingLead_consentStatus_status_idx" ON "MarketingLead" ("consentStatus", "status")',
  'CREATE INDEX IF NOT EXISTS "MarketingConsent_leadId_createdAt_idx" ON "MarketingConsent" ("leadId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "MarketingConsent_source_createdAt_idx" ON "MarketingConsent" ("source", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "LeadHistoryEvent_leadId_createdAt_idx" ON "LeadHistoryEvent" ("leadId", "createdAt")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "MarketingTemplate_key_key" ON "MarketingTemplate" ("key")',
  'CREATE INDEX IF NOT EXISTS "MarketingCampaign_status_scheduledAt_idx" ON "MarketingCampaign" ("status", "scheduledAt")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "CampaignRecipient_dedupeKey_key" ON "CampaignRecipient" ("dedupeKey")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "CampaignRecipient_campaignId_leadId_key" ON "CampaignRecipient" ("campaignId", "leadId")',
  'CREATE INDEX IF NOT EXISTS "CampaignRecipient_status_idx" ON "CampaignRecipient" ("status")',
  'CREATE INDEX IF NOT EXISTS "CampaignRecipient_leadId_idx" ON "CampaignRecipient" ("leadId")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "OutboundMessage_dedupeKey_key" ON "OutboundMessage" ("dedupeKey")',
  'CREATE INDEX IF NOT EXISTS "OutboundMessage_status_nextAttemptAt_idx" ON "OutboundMessage" ("status", "nextAttemptAt")',
  'CREATE INDEX IF NOT EXISTS "OutboundMessage_campaignId_idx" ON "OutboundMessage" ("campaignId")',
  'CREATE INDEX IF NOT EXISTS "OutboundMessage_leadId_idx" ON "OutboundMessage" ("leadId")',
  'CREATE INDEX IF NOT EXISTS "OutboundMessage_channel_createdAt_idx" ON "OutboundMessage" ("channel", "createdAt")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "MessageSuppression_phoneE164_key" ON "MessageSuppression" ("phoneE164")',
  'CREATE INDEX IF NOT EXISTS "MessageSuppression_reason_idx" ON "MessageSuppression" ("reason")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "LeadOpportunity_sourcePlatform_externalUrl_key" ON "LeadOpportunity" ("sourcePlatform", "externalUrl")',
  'CREATE INDEX IF NOT EXISTS "LeadOpportunity_status_idx" ON "LeadOpportunity" ("status")',
  'CREATE INDEX IF NOT EXISTS "LeadOpportunity_category_idx" ON "LeadOpportunity" ("category")',
];

const MARKETING_TABLE_NAMES = [
  "MarketingLead",
  "MarketingConsent",
  "LeadHistoryEvent",
  "MarketingTemplate",
  "MarketingCampaign",
  "CampaignRecipient",
  "OutboundMessage",
  "MessageSuppression",
  "LeadOpportunity",
];

function resolveAppRoot() {
  return path.resolve(__dirname, "..");
}

function readDatabaseUrl(appRoot) {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return process.env.DATABASE_URL.trim();
  }

  for (const fileName of [".env.production.local", ".env.local", ".env.production", ".env"]) {
    try {
      const contents = fs.readFileSync(path.join(appRoot, fileName), "utf8");
      const match = /^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)\s*$/.exec(contents);
      if (!match) continue;
      let value = match[1].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (value) return value;
    } catch {
      // Continue through the environment-file precedence list.
    }
  }

  return "file:./db/custom.db";
}

function normalizeSqlitePath(databaseUrl, appRoot) {
  const value = String(databaseUrl ?? "").trim();
  if (!value.startsWith("file:")) return null;
  let filePath = value.slice(5).split("?")[0];
  if (!filePath) return null;
  try {
    filePath = decodeURIComponent(filePath);
  } catch {
    // Keep the original path if it contains a literal percent sign.
  }
  if (!path.isAbsolute(filePath)) {
    // Prisma resolves relative SQLite paths from the prisma/ directory.
    filePath = path.resolve(appRoot, "prisma", filePath);
  }
  return path.resolve(filePath);
}

async function createSafetyBackup(databasePath) {
  const backupsDir = path.join(path.dirname(databasePath), "backups");
  await fsp.mkdir(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(
    backupsDir,
    path.basename(databasePath) + ".pre-marketing-crm-v1-" + stamp + ".bak"
  );
  await fsp.copyFile(databasePath, target);
  return target;
}

async function bootstrapMarketingSchema(databasePathOverride) {
  const appRoot = resolveAppRoot();
  const configuredUrl = readDatabaseUrl(appRoot);
  const databasePath = databasePathOverride
    ? path.resolve(String(databasePathOverride))
    : normalizeSqlitePath(configuredUrl, appRoot);

  if (!databasePath) {
    console.log("[MARKETING_BOOTSTRAP] Non-SQLite database detected; migration skipped.");
    return { databasePath: null, migrated: false, skipped: true };
  }

  let PrismaClient;
  try {
    ({ PrismaClient } = require("@prisma/client"));
  } catch (error) {
    throw new Error("[MARKETING_BOOTSTRAP] @prisma/client is unavailable: " + (error?.message || error));
  }

  const existedBeforeConnect = fs.existsSync(databasePath);
  const client = new PrismaClient({
    datasourceUrl: "file:" + databasePath.replace(/\\/g, "/"),
    log: ["error"],
  });

  try {
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");

    const tableRows = await client.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table'"
    );
    const tableNames = new Set(tableRows.map((row) => row.name));

    // Do not create a marketing-only database when the application's base DB
    // has not been initialized yet.
    if (!tableNames.has("User")) {
      console.log("[MARKETING_BOOTSTRAP] Base User table is missing; migration skipped.");
      return { databasePath, migrated: false, skipped: true };
    }

    const missingTables = MARKETING_TABLE_NAMES.filter((name) => !tableNames.has(name));
    if (missingTables.length > 0 && existedBeforeConnect) {
      // Flush SQLite WAL pages before taking the pre-migration copy.
      try {
        await client.$queryRawUnsafe("PRAGMA wal_checkpoint(FULL)");
      } catch {
        // A database without WAL mode can reject this pragma; the normal copy remains valid.
      }
      let backup;
      try {
        backup = await createSafetyBackup(databasePath);
      } catch (error) {
        console.error(
          "[MARKETING_BOOTSTRAP] Safety backup failed; CRM migration skipped without changing the database:",
          error && error.message ? error.message : error
        );
        return { databasePath, migrated: false, skipped: true, reason: "BACKUP_FAILED" };
      }
      console.log(
        "[MARKETING_BOOTSTRAP] Missing CRM tables (" + missingTables.join(", ") +
        "); pre-migration backup: " + backup
      );
    }

    await client.$transaction(
      async (tx) => {
        for (const statement of MARKETING_TABLES_SQL) {
          await tx.$executeRawUnsafe(statement);
        }
        for (const statement of MARKETING_INDEXES_SQL) {
          await tx.$executeRawUnsafe(statement);
        }
      },
      { maxWait: 30000, timeout: 60000 }
    );

    const verifiedRows = await client.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table'"
    );
    const verified = new Set(verifiedRows.map((row) => row.name));
    const stillMissing = MARKETING_TABLE_NAMES.filter((name) => !verified.has(name));
    if (stillMissing.length > 0) {
      throw new Error("CRM schema remains incomplete: " + stillMissing.join(", "));
    }

    const migrated = missingTables.length > 0;
    if (migrated) {
      console.log("[MARKETING_BOOTSTRAP] Smart Lead CRM tables and indexes are ready.");
    }
    return { databasePath, migrated, skipped: false };
  } finally {
    await client.$disconnect().catch(() => {});
  }
}

if (require.main === module) {
  bootstrapMarketingSchema()
    .then((result) => {
      console.log("[MARKETING_BOOTSTRAP] Ready: " + (result.databasePath ?? "—"));
    })
    .catch((error) => {
      console.error(
        "[MARKETING_BOOTSTRAP] FAILED:",
        error && error.stack ? error.stack : error
      );
      process.exitCode = 1;
    });
}

module.exports = {
  bootstrapMarketingSchema,
  MARKETING_TABLE_NAMES,
  MARKETING_TABLES_SQL,
  MARKETING_INDEXES_SQL,
  normalizeSqlitePath,
};
