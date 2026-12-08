"use strict";

/**
 * AI Growth Engine — additive SQLite bootstrap (separate phase).
 *
 * Runs AFTER the main production bootstrap (server.js chain). Creates the
 * nine Growth* tables and the PropertyImage.alt column when missing, after a
 * fresh safety backup. Purely additive: CREATE TABLE IF NOT EXISTS /
 * ADD COLUMN → safe to re-run on every boot, never touches existing rows or
 * columns of the production database. A failure here must NOT prevent the
 * site from booting — growth features degrade for that boot.
 *
 * Entry: runGrowthBootstrap(databasePath) — databasePath is the ABSOLUTE
 * SQLite path already resolved (and .env-expanded) by the main bootstrap.
 */

const fs = require("node:fs/promises");
const path = require("node:path");

const PHASE_LABEL = "pre-ai-growth-engine-v1";

const GROWTH_TABLES_SQL = [
  'CREATE TABLE IF NOT EXISTS "GrowthGoogleConnection" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL DEFAULT \'GOOGLE\', ' +
    '"status" TEXT NOT NULL DEFAULT \'DISCONNECTED\', ' +
    '"clientId" TEXT NOT NULL DEFAULT \'\', ' +
    '"clientSecretEnc" TEXT, ' +
    '"refreshTokenEnc" TEXT, ' +
    '"tokenExpiresAt" DATETIME, ' +
    '"grantedScopes" TEXT NOT NULL DEFAULT \'\', ' +
    '"siteUrl" TEXT, ' +
    '"sitePermissionLevel" TEXT, ' +
    '"analyticsPropertyId" TEXT, ' +
    '"analyticsPropertyName" TEXT, ' +
    '"lastSyncAt" DATETIME, ' +
    '"lastSyncError" TEXT, ' +
    '"lastSyncErrorAt" DATETIME, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthSyncRun" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"kind" TEXT NOT NULL, ' +
    '"trigger" TEXT NOT NULL DEFAULT \'MANUAL\', ' +
    '"status" TEXT NOT NULL DEFAULT \'RUNNING\', ' +
    '"startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"completedAt" DATETIME, ' +
    '"statsJson" TEXT NOT NULL DEFAULT \'{}\', ' +
    '"errorMessage" TEXT, ' +
    '"idempotencyKey" TEXT' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthSearchDaily" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"day" TEXT NOT NULL, ' +
    '"dimension" TEXT NOT NULL DEFAULT \'SITE\', ' +
    '"key" TEXT NOT NULL DEFAULT \'\', ' +
    '"impressions" INTEGER NOT NULL DEFAULT 0, ' +
    '"clicks" INTEGER NOT NULL DEFAULT 0, ' +
    '"ctr" REAL NOT NULL DEFAULT 0, ' +
    '"position" REAL NOT NULL DEFAULT 0, ' +
    '"fetchedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthKeywordOpportunity" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"dedupeKey" TEXT NOT NULL, ' +
    '"source" TEXT NOT NULL DEFAULT \'GSC\', ' +
    '"query" TEXT NOT NULL DEFAULT \'\', ' +
    '"area" TEXT NOT NULL DEFAULT \'\', ' +
    '"intent" TEXT NOT NULL DEFAULT \'\', ' +
    '"impressions" INTEGER, ' +
    '"clicks" INTEGER, ' +
    '"ctr" REAL, ' +
    '"position" REAL, ' +
    '"suggestedLanding" TEXT NOT NULL DEFAULT \'\', ' +
    '"rationale" TEXT NOT NULL DEFAULT \'\', ' +
    '"aiExplanation" TEXT, ' +
    '"aiEnhanced" BOOLEAN NOT NULL DEFAULT 0, ' +
    '"priority" INTEGER NOT NULL DEFAULT 0, ' +
    '"priorityExplanation" TEXT NOT NULL DEFAULT \'\', ' +
    '"status" TEXT NOT NULL DEFAULT \'NEW\', ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthAiSuggestion" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"dedupeKey" TEXT NOT NULL, ' +
    '"kind" TEXT NOT NULL, ' +
    '"targetType" TEXT NOT NULL, ' +
    '"targetId" TEXT, ' +
    '"targetUrl" TEXT, ' +
    '"targetLabel" TEXT NOT NULL DEFAULT \'\', ' +
    '"proposedValue" TEXT NOT NULL DEFAULT \'\', ' +
    '"originalValue" TEXT NOT NULL DEFAULT \'\', ' +
    '"rationale" TEXT NOT NULL DEFAULT \'\', ' +
    '"aiEnhanced" BOOLEAN NOT NULL DEFAULT 0, ' +
    '"status" TEXT NOT NULL DEFAULT \'PENDING\', ' +
    '"appliedAt" DATETIME, ' +
    '"appliedResultJson" TEXT NOT NULL DEFAULT \'{}\', ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthContentDraft" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"dedupeKey" TEXT NOT NULL, ' +
    '"kind" TEXT NOT NULL, ' +
    '"title" TEXT NOT NULL, ' +
    '"bodyMarkdown" TEXT NOT NULL DEFAULT \'\', ' +
    '"summary" TEXT NOT NULL DEFAULT \'\', ' +
    '"regionName" TEXT, ' +
    '"city" TEXT, ' +
    '"inventorySnapshotJson" TEXT NOT NULL DEFAULT \'{}\', ' +
    '"status" TEXT NOT NULL DEFAULT \'DRAFT\', ' +
    '"aiEnhanced" BOOLEAN NOT NULL DEFAULT 0, ' +
    '"publishedArticleId" TEXT, ' +
    '"publishedCmsPageId" TEXT, ' +
    '"reviewNote" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthShareLink" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"code" TEXT NOT NULL, ' +
    '"propertyId" TEXT, ' +
    '"targetUrl" TEXT NOT NULL, ' +
    '"channel" TEXT NOT NULL DEFAULT \'LINK\', ' +
    '"utmSource" TEXT NOT NULL DEFAULT \'\', ' +
    '"utmMedium" TEXT NOT NULL DEFAULT \'\', ' +
    '"utmCampaign" TEXT NOT NULL DEFAULT \'\', ' +
    '"utmContent" TEXT NOT NULL DEFAULT \'\', ' +
    '"utmTerm" TEXT NOT NULL DEFAULT \'\', ' +
    '"label" TEXT NOT NULL DEFAULT \'\', ' +
    '"clickCount" INTEGER NOT NULL DEFAULT 0, ' +
    '"lastClickAt" DATETIME, ' +
    '"createdBy" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthCampaignDaily" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"linkId" TEXT NOT NULL, ' +
    '"day" TEXT NOT NULL, ' +
    '"clicks" INTEGER NOT NULL DEFAULT 0' +
  ')',
  'CREATE TABLE IF NOT EXISTS "GrowthEventDaily" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"day" TEXT NOT NULL, ' +
    '"kind" TEXT NOT NULL, ' +
    '"channel" TEXT NOT NULL DEFAULT \'SITE\', ' +
    '"count" INTEGER NOT NULL DEFAULT 0' +
  ')',
];

const GROWTH_INDEXES_SQL = [
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthGoogleConnection_provider_key" ON "GrowthGoogleConnection"("provider")',
  'CREATE INDEX IF NOT EXISTS "GrowthSyncRun_kind_status_startedAt_idx" ON "GrowthSyncRun"("kind", "status", "startedAt")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthSyncRun_idempotencyKey_key" ON "GrowthSyncRun"("idempotencyKey")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthSearchDaily_day_dimension_key_key" ON "GrowthSearchDaily"("day", "dimension", "key")',
  'CREATE INDEX IF NOT EXISTS "GrowthSearchDaily_dimension_day_idx" ON "GrowthSearchDaily"("dimension", "day")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthKeywordOpportunity_dedupeKey_key" ON "GrowthKeywordOpportunity"("dedupeKey")',
  'CREATE INDEX IF NOT EXISTS "GrowthKeywordOpportunity_status_priority_idx" ON "GrowthKeywordOpportunity"("status", "priority")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthAiSuggestion_dedupeKey_key" ON "GrowthAiSuggestion"("dedupeKey")',
  'CREATE INDEX IF NOT EXISTS "GrowthAiSuggestion_status_kind_createdAt_idx" ON "GrowthAiSuggestion"("status", "kind", "createdAt")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthContentDraft_dedupeKey_key" ON "GrowthContentDraft"("dedupeKey")',
  'CREATE INDEX IF NOT EXISTS "GrowthContentDraft_status_kind_createdAt_idx" ON "GrowthContentDraft"("status", "kind", "createdAt")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthShareLink_code_key" ON "GrowthShareLink"("code")',
  'CREATE INDEX IF NOT EXISTS "GrowthShareLink_propertyId_idx" ON "GrowthShareLink"("propertyId")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthCampaignDaily_linkId_day_key" ON "GrowthCampaignDaily"("linkId", "day")',
  'CREATE INDEX IF NOT EXISTS "GrowthCampaignDaily_day_idx" ON "GrowthCampaignDaily"("day")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "GrowthEventDaily_day_kind_channel_key" ON "GrowthEventDaily"("day", "kind", "channel")',
  'CREATE INDEX IF NOT EXISTS "GrowthEventDaily_day_kind_idx" ON "GrowthEventDaily"("day", "kind")',
];

const GROWTH_TABLE_NAMES = [
  "GrowthGoogleConnection", "GrowthSyncRun", "GrowthSearchDaily",
  "GrowthKeywordOpportunity", "GrowthAiSuggestion", "GrowthContentDraft",
  "GrowthShareLink", "GrowthCampaignDaily", "GrowthEventDaily",
];

/** Optional additive columns on EXISTING tables (only ADDED when missing). */
const GROWTH_ADDABLE_COLUMNS = {
  PropertyImage: {
    alt: "TEXT NOT NULL DEFAULT ''",
  },
};

async function getTableNames(client) {
  const rows = await client.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  return new Set(rows.map((row) => row.name));
}

async function columnExists(client, tableName, columnName) {
  const rows = await client.$queryRawUnsafe('PRAGMA table_info("' + tableName + '")');
  return rows.some((row) => row.name === columnName);
}

/** Safety backup (DB + WAL/SHM sidecars) before any schema change. */
async function createGrowthSafetyBackup(databasePath) {
  const backupDirectory = path.join(path.dirname(databasePath), "backups");
  const backupPath = path.join(
    backupDirectory,
    path.basename(databasePath) + "." + PHASE_LABEL + ".bak"
  );
  const existing = await fs.stat(backupPath).catch(() => null);
  if (existing && existing.size > 0) {
    return { path: backupPath, created: false };
  }
  await fs.mkdir(backupDirectory, { recursive: true });
  const sources = [databasePath, databasePath + "-wal", databasePath + "-shm"];
  let copied = 0;
  for (const source of sources) {
    const stat = await fs.stat(source).catch(() => null);
    if (!stat || stat.size === 0) continue;
    await fs.copyFile(source, backupPath + (source === databasePath ? "" : path.basename(source)));
    copied += 1;
  }
  if (copied === 0) {
    throw new Error("Growth bootstrap safety backup failed: no readable database file at " + databasePath);
  }
  const backupStat = await fs.stat(backupPath).catch(() => null);
  if (!backupStat || backupStat.size === 0) {
    throw new Error("Growth bootstrap safety backup verification failed for " + backupPath);
  }
  return { path: backupPath, created: true };
}

/** Returns { migrated } — throws only on non-additive situations. */
async function ensureGrowthEngineSchema(client, databasePath) {
  const tableNames = await getTableNames(client);
  const missingTables = GROWTH_TABLE_NAMES.filter((name) => !tableNames.has(name));

  const missingAddable = [];
  for (const [tableName, columns] of Object.entries(GROWTH_ADDABLE_COLUMNS)) {
    if (!tableNames.has(tableName)) continue; // never create side tables here
    for (const [columnName, ddl] of Object.entries(columns)) {
      if (!(await columnExists(client, tableName, columnName))) {
        missingAddable.push({ tableName, columnName, ddl });
      }
    }
  }

  if (!missingTables.length && !missingAddable.length) return { migrated: false };

  const backup = await createGrowthSafetyBackup(databasePath);
  const missingDescription = [
    ...missingTables,
    ...missingAddable.map((c) => c.tableName + "." + c.columnName),
  ].join(", ");
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] AI Growth Engine schema is incomplete (missing: " +
    missingDescription + "); safety backup " +
    (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(
    async (tx) => {
      for (const statement of GROWTH_TABLES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
      for (const statement of GROWTH_INDEXES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
      for (const column of missingAddable) {
        await tx.$executeRawUnsafe('ALTER TABLE "' + column.tableName + '" ADD COLUMN "' + column.columnName + '" ' + column.ddl);
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  // Verify every table and column now exists (hard stop on incomplete migration).
  const after = await getTableNames(client);
  const stillMissing = GROWTH_TABLE_NAMES.filter((name) => !after.has(name));
  if (stillMissing.length) {
    throw new Error("AI Growth Engine schema migration is incomplete: missing " + stillMissing.join(", "));
  }
  for (const column of missingAddable) {
    if (!(await columnExists(client, column.tableName, column.columnName))) {
      throw new Error('AI Growth Engine schema migration is incomplete: missing "' + column.tableName + '"."' + column.columnName + '"');
    }
  }
  return { migrated: true };
}

/**
 * Entry point for the server.js boot chain. Never rejects: a bootstrap
 * failure is logged and growth features degrade for that boot — the website
 * itself MUST still start.
 */
async function runGrowthBootstrap(databasePath) {
  let client = null;
  try {
    const { PrismaClient } = require("@prisma/client");
    client = new PrismaClient({ log: ["error"] });
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const result = await ensureGrowthEngineSchema(client, databasePath);
    if (result.migrated) {
      console.log("[VILASENTO_DB_BOOTSTRAP] AI Growth Engine tables are ready.");
    }
  } catch (error) {
    console.error(
      "[VILASENTO_DB_BOOTSTRAP] AI Growth Engine schema bootstrap failed — growth features disabled this boot:",
      error && error.message ? error.message : error
    );
  } finally {
    if (client) await client.$disconnect().catch(() => {});
  }
}

module.exports = {
  ensureGrowthEngineSchema,
  runGrowthBootstrap,
  GROWTH_TABLE_NAMES,
};
