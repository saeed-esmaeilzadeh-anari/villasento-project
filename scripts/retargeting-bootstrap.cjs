#!/usr/bin/env node
"use strict";
/**
 * VilaSento Smart Retargeting — standalone additive schema bootstrap.
 *
 * Creates the 9 retargeting tables + indexes with CREATE TABLE IF NOT EXISTS
 * (idempotent, safe on every boot, never touches existing rows/columns) and
 * takes a safety backup before the first migration, following the exact
 * conventions of the main production-bootstrap.cjs.
 *
 * Wired into `npm run build` right after the main bootstrap so every
 * production build migrates its own SQLite database BEFORE `next build`
 * prerenders /sitemap.xml. A failure here must never break the build/site —
 * retargeting degrades gracefully (see src/lib/retargeting/*).
 */
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const RETARGETING_TABLES_SQL = [
  'CREATE TABLE IF NOT EXISTS "PushSubscription" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"userId" TEXT, "provider" TEXT NOT NULL, "endpoint" TEXT NOT NULL, ' +
    '"p256dh" TEXT, "auth" TEXT, "userAgent" TEXT, ' +
    '"isActive" BOOLEAN NOT NULL DEFAULT 1, ' +
    '"lastError" TEXT, "lastErrorAt" DATETIME, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "PushSubscription_endpoint_key" UNIQUE ("endpoint")' +
  ")",
  'CREATE TABLE IF NOT EXISTS "NotificationPreference" (' +
    '"userId" TEXT NOT NULL PRIMARY KEY, ' +
    '"push" BOOLEAN NOT NULL DEFAULT 0, "telegram" BOOLEAN NOT NULL DEFAULT 0, ' +
    '"bale" BOOLEAN NOT NULL DEFAULT 0, "inApp" BOOLEAN NOT NULL DEFAULT 1, ' +
    '"categories" TEXT NOT NULL DEFAULT \'ALL\', ' +
    '"quietStart" INTEGER, "quietEnd" INTEGER, ' +
    '"updatedAt" DATETIME NOT NULL' +
  ")",
  'CREATE TABLE IF NOT EXISTS "RetargetingConsent" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"userId" TEXT, "anonymousId" TEXT, ' +
    '"baseConsent" BOOLEAN NOT NULL, "pushOptIn" BOOLEAN NOT NULL DEFAULT 0, ' +
    '"grantedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "revokedAt" DATETIME, ' +
    '"policyVersion" TEXT NOT NULL DEFAULT \'2026-12-21\', ' +
    '"ip" TEXT, "userAgent" TEXT' +
  ")",
  'CREATE TABLE IF NOT EXISTS "RetargetingEvent" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"name" TEXT NOT NULL, "userId" TEXT, "anonymousId" TEXT, ' +
    '"listingId" TEXT, "regionId" TEXT, "campaignId" TEXT, ' +
    '"channel" TEXT NOT NULL DEFAULT \'SITE\', ' +
    '"props" TEXT NOT NULL DEFAULT \'{}\', ' +
    '"day" TEXT NOT NULL, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ")",
  'CREATE TABLE IF NOT EXISTS "RetargetingTemplate" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"key" TEXT NOT NULL, "channel" TEXT NOT NULL DEFAULT \'ALL\', ' +
    '"title" TEXT NOT NULL, "body" TEXT NOT NULL, ' +
    '"urlTemplate" TEXT NOT NULL DEFAULT \'/\', ' +
    '"locale" TEXT NOT NULL DEFAULT \'fa\', ' +
    '"enabled" BOOLEAN NOT NULL DEFAULT 1, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "RetargetingTemplate_key_key" UNIQUE ("key")' +
  ")",
  'CREATE TABLE IF NOT EXISTS "RetargetingAudience" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"slug" TEXT NOT NULL, "name" TEXT NOT NULL, ' +
    '"description" TEXT NOT NULL DEFAULT \'\', ' +
    '"kind" TEXT NOT NULL DEFAULT \'first_party\', ' +
    '"definition" TEXT NOT NULL DEFAULT \'{}\', ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "RetargetingAudience_slug_key" UNIQUE ("slug")' +
  ")",
  'CREATE TABLE IF NOT EXISTS "RetargetingCampaign" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"name" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT \'DRAFT\', ' +
    '"audienceSlug" TEXT NOT NULL, "templateKey" TEXT NOT NULL, ' +
    '"channels" TEXT NOT NULL DEFAULT \'[]\', ' +
    '"campaignIdShort" TEXT NOT NULL UNIQUE, ' +
    '"scheduledAt" DATETIME, "startedAt" DATETIME, "completedAt" DATETIME, ' +
    '"stopRequested" BOOLEAN NOT NULL DEFAULT 0, ' +
    '"frequencyCapPerDay" INTEGER NOT NULL DEFAULT 1, ' +
    '"sentCount" INTEGER NOT NULL DEFAULT 0, "failedCount" INTEGER NOT NULL DEFAULT 0, ' +
    '"clickedCount" INTEGER NOT NULL DEFAULT 0, ' +
    '"createdBy" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL' +
  ")",
  'CREATE TABLE IF NOT EXISTS "RetargetingDelivery" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"campaignId" TEXT, "channel" TEXT NOT NULL, "provider" TEXT NOT NULL, ' +
    '"userId" TEXT, "targetMask" TEXT, "eventKey" TEXT NOT NULL, ' +
    '"dedupeKey" TEXT NOT NULL, ' +
    '"status" TEXT NOT NULL DEFAULT \'QUEUED\', ' +
    '"retries" INTEGER NOT NULL DEFAULT 0, "error" TEXT, ' +
    '"providerMessageId" TEXT, "payload" TEXT NOT NULL DEFAULT \'{}\', ' +
    '"sentAt" DATETIME, "clickedAt" DATETIME, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "RetargetingDelivery_dedupeKey_key" UNIQUE ("dedupeKey")' +
  ")",
  'CREATE TABLE IF NOT EXISTS "RetargetingLinkCode" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL, "codeHash" TEXT NOT NULL, "userId" TEXT NOT NULL, ' +
    '"expiresAt" DATETIME NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, ' +
    '"consumedAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "RetargetingLinkCode_codeHash_key" UNIQUE ("codeHash")' +
  ")",
];

const RETARGETING_INDEXES_SQL = [
  'CREATE INDEX IF NOT EXISTS "PushSubscription_userId_isActive_idx" ON "PushSubscription" ("userId", "isActive")',
  'CREATE INDEX IF NOT EXISTS "PushSubscription_provider_isActive_idx" ON "PushSubscription" ("provider", "isActive")',
  'CREATE INDEX IF NOT EXISTS "RetargetingConsent_userId_idx" ON "RetargetingConsent" ("userId")',
  'CREATE INDEX IF NOT EXISTS "RetargetingConsent_anonymousId_idx" ON "RetargetingConsent" ("anonymousId")',
  'CREATE INDEX IF NOT EXISTS "RetargetingEvent_name_day_idx" ON "RetargetingEvent" ("name", "day")',
  'CREATE INDEX IF NOT EXISTS "RetargetingEvent_userId_createdAt_idx" ON "RetargetingEvent" ("userId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "RetargetingEvent_campaignId_idx" ON "RetargetingEvent" ("campaignId")',
  'CREATE INDEX IF NOT EXISTS "RetargetingCampaign_status_scheduledAt_idx" ON "RetargetingCampaign" ("status", "scheduledAt")',
  'CREATE INDEX IF NOT EXISTS "RetargetingDelivery_status_createdAt_idx" ON "RetargetingDelivery" ("status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "RetargetingDelivery_campaignId_idx" ON "RetargetingDelivery" ("campaignId")',
  'CREATE INDEX IF NOT EXISTS "RetargetingDelivery_userId_eventKey_createdAt_idx" ON "RetargetingDelivery" ("userId", "eventKey", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "RetargetingLinkCode_provider_userId_idx" ON "RetargetingLinkCode" ("provider", "userId")',
];

const RETARGETING_TABLE_NAMES = [
  "PushSubscription", "NotificationPreference", "RetargetingConsent",
  "RetargetingEvent", "RetargetingTemplate", "RetargetingAudience",
  "RetargetingCampaign", "RetargetingDelivery", "RetargetingLinkCode",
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
      if (match) {
        let value = match[1].trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        if (value) return value;
      }
    } catch {
      continue;
    }
  }
  return "file:./db/custom.db"; // development default (relative to prisma/)
}

/** Resolve a SQLite file path (file: URLs and plain paths, relative to root). */
function normalizeSqlitePath(databaseUrl, appRoot) {
  let value = databaseUrl.trim();
  if (value.startsWith("file:")) value = value.slice(5);
  if (!value) return null;
  if (!path.isAbsolute(value)) {
    // Prisma resolves relative SQLite paths against the prisma/ directory.
    value = path.resolve(appRoot, "prisma", value);
  }
  return value;
}

async function createSafetyBackup(databasePath, tag) {
  try {
    const backupsDir = path.join(path.dirname(databasePath), "backups");
    await fsp.mkdir(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(backupsDir, path.basename(databasePath) + "." + tag + "-" + stamp + ".bak");
    await fsp.copyFile(databasePath, target);
    return { created: true, path: target };
  } catch (e) {
    return { created: false, path: null, error: e && e.message };
  }
}

async function bootstrapRetargetingSchema() {
  const appRoot = resolveAppRoot();
  const raw = readDatabaseUrl(appRoot);
  const databasePath = normalizeSqlitePath(raw, appRoot);
  if (!databasePath) {
    console.log("[RETARGETING_BOOTSTRAP] No SQLite database configured — skipped");
    return { databasePath: null, migrated: false };
  }

  let PrismaClient;
  try {
    ({ PrismaClient } = require("@prisma/client"));
  } catch (e) {
    console.log("[RETARGETING_BOOTSTRAP] @prisma/client unavailable — skipped:", e && e.message);
    return { databasePath, migrated: false };
  }

  const client = new PrismaClient({ datasourceUrl: "file:" + databasePath, log: ["error"] });
  try {
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const tableRows = await client.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table'"
    );
    const tableNames = new Set(tableRows.map((r) => r.name));
    const missing = RETARGETING_TABLE_NAMES.filter((name) => !tableNames.has(name));

    if (missing.length) {
      if (fs.existsSync(databasePath)) {
        const backup = await createSafetyBackup(databasePath, "pre-retargeting-v1");
        console.log(
          "[RETARGETING_BOOTSTRAP] Missing tables (" + missing.join(", ") + "); safety backup " +
          (backup.created ? "created" : "FAILED") + (backup.path ? " at " + backup.path : "")
        );
      }
      await client.$transaction(
        async (tx) => {
          for (const statement of RETARGETING_TABLES_SQL) await tx.$executeRawUnsafe(statement);
          for (const statement of RETARGETING_INDEXES_SQL) await tx.$executeRawUnsafe(statement);
        },
        { maxWait: 30000, timeout: 60000 }
      );
      console.log("[RETARGETING_BOOTSTRAP] Smart Retargeting tables are ready.");
      return { databasePath, migrated: true };
    }
    return { databasePath, migrated: false };
  } finally {
    await client.$disconnect().catch(() => {});
  }
}

if (require.main === module) {
  bootstrapRetargetingSchema()
    .then((result) => {
      console.log("[RETARGETING_BOOTSTRAP] Ready: " + (result.databasePath ?? "—"));
      process.exit(0);
    })
    .catch((error) => {
      // A failure here must NOT break the build/site — retargeting degrades.
      console.error("[RETARGETING_BOOTSTRAP] FAILED (retargeting disabled this boot):", error && error.message ? error.message : error);
      process.exit(0);
    });
}

module.exports = { bootstrapRetargetingSchema, RETARGETING_TABLE_NAMES, RETARGETING_TABLES_SQL };
