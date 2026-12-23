"use strict";

/**
 * Production startup guard for cPanel standalone deployments.
 * It resolves SQLite paths, refuses to create blank databases, backs up the
 * existing SQLite file/WAL, and applies only additive support-schema changes.
 * No Prisma CLI, npm, npx, Python, or shell command is needed on the host.
 */
const fs = require("node:fs/promises");
const path = require("node:path");

const EXPECTED_PRISMA_VERSION = "6.19.3";

const REQUIRED_COLUMNS = {
  SupportConversation: [
    "id", "userId", "guestToken", "guestName", "guestPhone", "assignedAgentId",
    "subject", "category", "status", "priority", "relatedEntityType",
    "relatedEntityId", "contextJson", "unreadForAgent", "unreadForUser",
    "lastMessageAt", "firstResponseAt", "closedAt", "createdAt", "updatedAt",
  ],
  SupportMessage: [
    "id", "conversationId", "senderId", "senderType", "messageType", "content",
    "fileUrl", "fileName", "fileSize", "fileMime", "status", "deliveredAt",
    "readAt", "createdAt",
  ],
  SupportAgent: [
    "id", "userId", "availabilityStatus", "lastSeenAt", "createdAt",
  ],
};

const REQUIRED_BASE_TABLES = ["User", "Faq"];

const CREATE_TABLES = [
  'CREATE TABLE IF NOT EXISTS "SupportConversation" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"userId" TEXT, "guestToken" TEXT, "guestName" TEXT, "guestPhone" TEXT, ' +
    '"assignedAgentId" TEXT, "subject" TEXT NOT NULL DEFAULT \'\', ' +
    '"category" TEXT NOT NULL DEFAULT \'OTHER\', ' +
    '"status" TEXT NOT NULL DEFAULT \'NEW\', ' +
    '"priority" TEXT NOT NULL DEFAULT \'NORMAL\', ' +
    '"relatedEntityType" TEXT, "relatedEntityId" TEXT, ' +
    '"contextJson" TEXT NOT NULL DEFAULT \'\', ' +
    '"unreadForAgent" INTEGER NOT NULL DEFAULT 0, ' +
    '"unreadForUser" INTEGER NOT NULL DEFAULT 0, ' +
    '"lastMessageAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"firstResponseAt" DATETIME, "closedAt" DATETIME, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "SupportConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE, ' +
    'CONSTRAINT "SupportConversation_assignedAgentId_fkey" FOREIGN KEY ("assignedAgentId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "SupportMessage" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "conversationId" TEXT NOT NULL, "senderId" TEXT, ' +
    '"senderType" TEXT NOT NULL DEFAULT \'USER\', ' +
    '"messageType" TEXT NOT NULL DEFAULT \'TEXT\', ' +
    '"content" TEXT NOT NULL DEFAULT \'\', ' +
    '"fileUrl" TEXT, "fileName" TEXT, "fileSize" INTEGER, "fileMime" TEXT, ' +
    '"status" TEXT NOT NULL DEFAULT \'SENT\', ' +
    '"deliveredAt" DATETIME, "readAt" DATETIME, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "SupportMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE, ' +
    'CONSTRAINT "SupportMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "SupportAgent" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, ' +
    '"availabilityStatus" TEXT NOT NULL DEFAULT \'OFFLINE\', ' +
    '"lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "SupportAgent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE' +
  ')',
];

const CREATE_INDEXES = [
  'CREATE INDEX IF NOT EXISTS "SupportConversation_userId_status_idx" ON "SupportConversation" ("userId", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_guestToken_status_idx" ON "SupportConversation" ("guestToken", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_assignedAgentId_status_idx" ON "SupportConversation" ("assignedAgentId", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_status_lastMessageAt_idx" ON "SupportConversation" ("status", "lastMessageAt")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_relatedEntityType_relatedEntityId_idx" ON "SupportConversation" ("relatedEntityType", "relatedEntityId")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_category_status_idx" ON "SupportConversation" ("category", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportMessage_conversationId_createdAt_idx" ON "SupportMessage" ("conversationId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "SupportMessage_senderType_status_idx" ON "SupportMessage" ("senderType", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportMessage_conversationId_senderType_status_idx" ON "SupportMessage" ("conversationId", "senderType", "status")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "SupportAgent_userId_key" ON "SupportAgent" ("userId")',
  'CREATE INDEX IF NOT EXISTS "SupportAgent_availabilityStatus_idx" ON "SupportAgent" ("availabilityStatus")',
  'CREATE INDEX IF NOT EXISTS "SupportAgent_lastSeenAt_idx" ON "SupportAgent" ("lastSeenAt")',
];

// SQLite cannot add CURRENT_TIMESTAMP as a non-constant ALTER TABLE default.
// Those columns are therefore treated as non-additive in an existing partial table.
const ADDABLE_COLUMNS = {
  SupportConversation: {
    userId: "TEXT",
    guestToken: "TEXT",
    guestName: "TEXT",
    guestPhone: "TEXT",
    assignedAgentId: "TEXT",
    subject: "TEXT NOT NULL DEFAULT ''",
    category: "TEXT NOT NULL DEFAULT 'OTHER'",
    status: "TEXT NOT NULL DEFAULT 'NEW'",
    priority: "TEXT NOT NULL DEFAULT 'NORMAL'",
    relatedEntityType: "TEXT",
    relatedEntityId: "TEXT",
    contextJson: "TEXT NOT NULL DEFAULT ''",
    unreadForAgent: "INTEGER NOT NULL DEFAULT 0",
    unreadForUser: "INTEGER NOT NULL DEFAULT 0",
    firstResponseAt: "DATETIME",
    closedAt: "DATETIME",
    updatedAt: "DATETIME",
  },
  SupportMessage: {
    senderId: "TEXT",
    senderType: "TEXT NOT NULL DEFAULT 'USER'",
    messageType: "TEXT NOT NULL DEFAULT 'TEXT'",
    content: "TEXT NOT NULL DEFAULT ''",
    fileUrl: "TEXT",
    fileName: "TEXT",
    fileSize: "INTEGER",
    fileMime: "TEXT",
    status: "TEXT NOT NULL DEFAULT 'SENT'",
    deliveredAt: "DATETIME",
    readAt: "DATETIME",
  },
  SupportAgent: {
    availabilityStatus: "TEXT NOT NULL DEFAULT 'OFFLINE'",
  },
};

const NON_ADDABLE_COLUMNS = {
  SupportConversation: ["id", "lastMessageAt", "createdAt"],
  SupportMessage: ["id", "conversationId", "createdAt"],
  SupportAgent: ["id", "userId", "lastSeenAt", "createdAt"],
};

// ── Messenger-bot tables (Bale + Telegram integration) ──
// Purely additive: CREATE TABLE IF NOT EXISTS → safe to re-run on every boot,
// never touches existing rows or columns of the production database.
const BOT_TABLES_SQL = [
  'CREATE TABLE IF NOT EXISTS "BotProviderConfig" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT 0, ' +
    '"tokenEnc" TEXT, "tokenMask" TEXT, ' +
    '"botId" TEXT, "botUsername" TEXT, "botName" TEXT, ' +
    '"webhookSecret" TEXT NOT NULL DEFAULT \'\', ' +
    '"webhookRegistered" BOOLEAN NOT NULL DEFAULT 0, "webhookUrl" TEXT, ' +
    '"status" TEXT NOT NULL DEFAULT \'UNCONFIGURED\', ' +
    '"lastOkAt" DATETIME, "lastError" TEXT, "lastErrorAt" DATETIME, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "BotProviderConfig_provider_key" UNIQUE ("provider")' +
  ')',
  'CREATE TABLE IF NOT EXISTS "BotChatBinding" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL, "chatId" TEXT NOT NULL, ' +
    '"userId" TEXT, "roleSnapshot" TEXT, "chatTitle" TEXT, ' +
    '"status" TEXT NOT NULL DEFAULT \'ACTIVE\', ' +
    '"connectedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"lastSeenAt" DATETIME, "revokedAt" DATETIME, ' +
    'CONSTRAINT "BotChatBinding_provider_chatId_key" UNIQUE ("provider", "chatId"), ' +
    'CONSTRAINT "BotChatBinding_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "BotConnectCode" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL, "codeHash" TEXT NOT NULL, "userId" TEXT NOT NULL, ' +
    '"expiresAt" DATETIME NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, ' +
    '"consumedAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "BotConnectCode_codeHash_key" UNIQUE ("codeHash"), ' +
    'CONSTRAINT "BotConnectCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "BotInboundUpdate" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL, "updateId" TEXT NOT NULL, ' +
    '"chatId" TEXT, "fromBotUserId" TEXT, "fromUsername" TEXT, ' +
    '"kind" TEXT NOT NULL DEFAULT \'MESSAGE\', "text" TEXT, ' +
    '"payloadJson" TEXT NOT NULL DEFAULT \'\', ' +
    '"processedAt" DATETIME, "processError" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "BotInboundUpdate_provider_updateId_key" UNIQUE ("provider", "updateId")' +
  ')',
  'CREATE TABLE IF NOT EXISTS "BotOutbox" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL, "eventKey" TEXT NOT NULL, "dedupeKey" TEXT NOT NULL, ' +
    '"chatId" TEXT, "messageJson" TEXT NOT NULL DEFAULT \'\', ' +
    '"status" TEXT NOT NULL DEFAULT \'PENDING\', "attempts" INTEGER NOT NULL DEFAULT 0, ' +
    '"maxAttempts" INTEGER NOT NULL DEFAULT 5, ' +
    '"nextAttemptAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"sentAt" DATETIME, "lastError" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "BotOutbox_provider_dedupeKey_key" UNIQUE ("provider", "dedupeKey")' +
  ')',
  'CREATE TABLE IF NOT EXISTS "BotNotificationPreference" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"provider" TEXT NOT NULL, "eventKey" TEXT NOT NULL, ' +
    '"enabled" BOOLEAN NOT NULL DEFAULT 1, "updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "BotNotificationPreference_provider_eventKey_key" UNIQUE ("provider", "eventKey")' +
  ')',
  'CREATE TABLE IF NOT EXISTS "BotAuditLog" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"actorUserId" TEXT, "provider" TEXT, "action" TEXT NOT NULL, ' +
    '"entity" TEXT NOT NULL, "entityId" TEXT, "meta" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
  ')',
];

const BOT_INDEXES_SQL = [
  'CREATE INDEX IF NOT EXISTS "BotChatBinding_provider_status_idx" ON "BotChatBinding" ("provider", "status")',
  'CREATE INDEX IF NOT EXISTS "BotChatBinding_userId_idx" ON "BotChatBinding" ("userId")',
  'CREATE INDEX IF NOT EXISTS "BotConnectCode_provider_userId_idx" ON "BotConnectCode" ("provider", "userId")',
  'CREATE INDEX IF NOT EXISTS "BotInboundUpdate_provider_chatId_createdAt_idx" ON "BotInboundUpdate" ("provider", "chatId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "BotInboundUpdate_provider_kind_createdAt_idx" ON "BotInboundUpdate" ("provider", "kind", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "BotOutbox_provider_status_nextAttemptAt_idx" ON "BotOutbox" ("provider", "status", "nextAttemptAt")',
  'CREATE INDEX IF NOT EXISTS "BotOutbox_provider_eventKey_createdAt_idx" ON "BotOutbox" ("provider", "eventKey", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "BotAuditLog_action_createdAt_idx" ON "BotAuditLog" ("action", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "BotAuditLog_provider_createdAt_idx" ON "BotAuditLog" ("provider", "createdAt")',
];

const BOT_TABLE_NAMES = [
  "BotProviderConfig", "BotChatBinding", "BotConnectCode", "BotInboundUpdate",
  "BotOutbox", "BotNotificationPreference", "BotAuditLog",
];

// ── Trust & Verification tables (Phase 1) ──
// Purely additive: CREATE TABLE IF NOT EXISTS / ADD COLUMN → safe to re-run on
// every boot, never touches existing rows or columns of the production database.
const TRUST_TABLES_SQL = [
  'CREATE TABLE IF NOT EXISTS "PropertyVerification" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"propertyId" TEXT NOT NULL, ' +
    '"kind" TEXT NOT NULL, ' +
    '"status" TEXT NOT NULL DEFAULT \'PENDING\', ' +
    '"requesterId" TEXT, "reviewerId" TEXT, ' +
    '"evidenceUrl" TEXT, "note" TEXT, ' +
    '"reviewedAt" DATETIME, "expiresAt" DATETIME, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "PropertyVerification_propertyId_kind_key" UNIQUE ("propertyId", "kind"), ' +
    'CONSTRAINT "PropertyVerification_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property" ("id") ON DELETE CASCADE ON UPDATE CASCADE, ' +
    'CONSTRAINT "PropertyVerification_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "VerificationEvent" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"verificationId" TEXT NOT NULL, ' +
    '"type" TEXT NOT NULL, "actorId" TEXT, "message" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "VerificationEvent_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES "PropertyVerification" ("id") ON DELETE CASCADE ON UPDATE CASCADE' +
  ')',
];

const TRUST_INDEXES_SQL = [
  'CREATE INDEX IF NOT EXISTS "PropertyVerification_status_idx" ON "PropertyVerification" ("status")',
  'CREATE INDEX IF NOT EXISTS "PropertyVerification_propertyId_status_idx" ON "PropertyVerification" ("propertyId", "status")',
  'CREATE INDEX IF NOT EXISTS "VerificationEvent_verificationId_createdAt_idx" ON "VerificationEvent" ("verificationId", "createdAt")',
  // PropertyView.kind (additive column, Phase 1) + supporting index
  'CREATE INDEX IF NOT EXISTS "PropertyView_kind_day_idx" ON "PropertyView" ("kind", "day")',
];

const TRUST_TABLE_NAMES = ["PropertyVerification", "VerificationEvent"];
// ── Growth tables (Phases 2 & 5: Hunter / reverse market / loyalty / digest) ──
// Purely additive: CREATE TABLE IF NOT EXISTS / ADD COLUMN → safe on every boot.
const GROWTH_TABLES_SQL = [
  'CREATE TABLE IF NOT EXISTS "SavedSearch" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"userId" TEXT NOT NULL, ' +
    '"name" TEXT NOT NULL, ' +
    '"queryJson" TEXT NOT NULL, ' +
    '"lastRunAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"lastCount" INTEGER NOT NULL DEFAULT 0, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "SavedSearch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "PropertyRequest" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"userId" TEXT, ' +
    '"name" TEXT NOT NULL, ' +
    '"phone" TEXT NOT NULL, ' +
    '"transactionType" TEXT NOT NULL, ' +
    '"propertyType" TEXT NOT NULL, ' +
    '"cityId" TEXT, "regionId" TEXT, ' +
    '"minPrice" REAL, "maxPrice" REAL, "minSize" INTEGER, "minBedrooms" INTEGER, ' +
    '"description" TEXT NOT NULL DEFAULT \'\', ' +
    '"status" TEXT NOT NULL DEFAULT \'OPEN\', ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    '"updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "PropertyRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE, ' +
    'CONSTRAINT "PropertyRequest_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City" ("id") ON DELETE SET NULL ON UPDATE CASCADE, ' +
    'CONSTRAINT "PropertyRequest_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region" ("id") ON DELETE SET NULL ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "PropertyRequestOffer" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"requestId" TEXT NOT NULL, ' +
    '"propertyId" TEXT NOT NULL, ' +
    '"userId" TEXT NOT NULL, ' +
    '"message" TEXT NOT NULL DEFAULT \'\', ' +
    '"status" TEXT NOT NULL DEFAULT \'SENT\', ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "PropertyRequestOffer_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PropertyRequest" ("id") ON DELETE CASCADE ON UPDATE CASCADE, ' +
    'CONSTRAINT "PropertyRequestOffer_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property" ("id") ON DELETE CASCADE ON UPDATE CASCADE, ' +
    'CONSTRAINT "PropertyRequestOffer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE, ' +
    'CONSTRAINT "PropertyRequestOffer_requestId_propertyId_key" UNIQUE ("requestId", "propertyId")' +
  ')',
  'CREATE TABLE IF NOT EXISTS "ReferralAccount" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"userId" TEXT NOT NULL, ' +
    '"code" TEXT NOT NULL, ' +
    '"creditBalance" INTEGER NOT NULL DEFAULT 0, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "ReferralAccount_userId_key" UNIQUE ("userId"), ' +
    'CONSTRAINT "ReferralAccount_code_key" UNIQUE ("code"), ' +
    'CONSTRAINT "ReferralAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "ReferralLedger" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, ' +
    '"accountId" TEXT NOT NULL, ' +
    '"amount" INTEGER NOT NULL, ' +
    '"kind" TEXT NOT NULL, ' +
    '"sourceRef" TEXT, "bookingId" TEXT, "note" TEXT, ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "ReferralLedger_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ReferralAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE' +
  ')',
];

const GROWTH_INDEXES_SQL = [
  'CREATE INDEX IF NOT EXISTS "SavedSearch_userId_createdAt_idx" ON "SavedSearch" ("userId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "PropertyRequest_status_createdAt_idx" ON "PropertyRequest" ("status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "PropertyRequest_userId_idx" ON "PropertyRequest" ("userId")',
  'CREATE INDEX IF NOT EXISTS "PropertyRequestOffer_requestId_idx" ON "PropertyRequestOffer" ("requestId")',
  'CREATE INDEX IF NOT EXISTS "PropertyRequestOffer_userId_idx" ON "PropertyRequestOffer" ("userId")',
  'CREATE INDEX IF NOT EXISTS "ReferralLedger_accountId_createdAt_idx" ON "ReferralLedger" ("accountId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "ReferralAccount_referredById_idx" ON "ReferralAccount" ("referredById")',
  // AgentProfile.slug (additive column, Phase 2) + unique index
  'CREATE UNIQUE INDEX IF NOT EXISTS "AgentProfile_slug_key" ON "AgentProfile" ("slug")',
];

const GROWTH_TABLE_NAMES = ["SavedSearch", "PropertyRequest", "PropertyRequestOffer", "ReferralAccount", "ReferralLedger"];

// ── Growth tables (Phases 2 & 5: Hunter / reverse market / loyalty / digest) ──
function parseEnvValue(raw) {
  const value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) return value.slice(1, -1);
  return value.replace(/\s+#.*$/, "").trim();
}

async function readDatabaseUrl(appRoot) {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return process.env.DATABASE_URL.trim();
  }

  const envFiles = [".env.production.local", ".env.local", ".env.production", ".env"];
  for (const fileName of envFiles) {
    let contents;
    try {
      contents = await fs.readFile(path.join(appRoot, fileName), "utf8");
    } catch {
      continue;
    }
    for (const line of contents.split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)\s*$/.exec(line);
      if (match) {
        const value = parseEnvValue(match[1]);
        if (value) return value;
      }
    }
  }
  throw new Error("DATABASE_URL is not defined in cPanel environment variables or application .env files.");
}

function normalizeSqliteDatabaseUrl(databaseUrl, appRoot) {
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("VillaSento uses SQLite in this deployment. DATABASE_URL must use the file: prefix.");
  }

  let rawPath = databaseUrl.slice("file:".length);
  const suffixIndex = rawPath.search(/[?#]/);
  const suffix = suffixIndex >= 0 ? rawPath.slice(suffixIndex) : "";
  if (suffixIndex >= 0) rawPath = rawPath.slice(0, suffixIndex);

  try {
    rawPath = decodeURIComponent(rawPath);
  } catch {
    throw new Error("DATABASE_URL contains an invalid percent-encoded SQLite path.");
  }

  if (process.platform === "win32" && /^\/[A-Za-z]:[\\/]/.test(rawPath)) {
    rawPath = rawPath.slice(1);
  }
  if (!rawPath || rawPath === ":memory:") {
    throw new Error("DATABASE_URL must point to a persistent SQLite database file.");
  }

  const absolutePath = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(appRoot, rawPath);

  return { url: "file:" + absolutePath + suffix, filePath: absolutePath };
}

async function getTableNames(client) {
  const rows = await client.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  return new Set(rows.map((row) => row.name));
}

async function getTableColumns(client, tableName) {
  const rows = await client.$queryRawUnsafe('PRAGMA table_info("' + tableName + '")');
  return new Set(rows.map((row) => row.name));
}

async function inspectSupportSchema(client) {
  const tableNames = await getTableNames(client);
  const missingBaseTables = REQUIRED_BASE_TABLES.filter((name) => !tableNames.has(name));
  const missingTables = ["SupportConversation", "SupportMessage", "SupportAgent"]
    .filter((name) => !tableNames.has(name));
  const missingColumns = {};

  if (tableNames.has("Faq")) {
    const columns = await getTableColumns(client, "Faq");
    if (!columns.has("category")) missingColumns.Faq = ["category"];
  }

  // The Region boundary column participates in readiness only when the
  // Region table itself exists (it is created by prisma db push, not here).
  if (tableNames.has("Region")) {
    const columns = await getTableColumns(client, "Region");
    if (columns.has("geoStatus") && !columns.has("boundaryGeoJson")) {
      missingColumns.Region = ["boundaryGeoJson"];
    }
  }

  for (const [tableName, requiredColumns] of Object.entries(REQUIRED_COLUMNS)) {
    if (!tableNames.has(tableName)) continue;
    const columns = await getTableColumns(client, tableName);
    const missing = requiredColumns.filter((name) => !columns.has(name));
    if (missing.length) missingColumns[tableName] = missing;
  }

  return {
    ready: missingBaseTables.length === 0 &&
      missingTables.length === 0 &&
      Object.keys(missingColumns).length === 0,
    missingBaseTables,
    missingTables,
    missingColumns,
  };
}

async function ensureAddableColumns(tx, tableName) {
  const columns = await getTableColumns(tx, tableName);
  const required = REQUIRED_COLUMNS[tableName];
  const nonAddable = new Set(NON_ADDABLE_COLUMNS[tableName] || []);
  const additions = ADDABLE_COLUMNS[tableName] || {};

  for (const columnName of required) {
    if (columns.has(columnName)) continue;
    if (nonAddable.has(columnName) || !additions[columnName]) {
      throw new Error(
        'Existing ' + tableName + ' table is incomplete; missing non-additive column "' +
        columnName + '". Migration stopped without rewriting existing rows.'
      );
    }
    await tx.$executeRawUnsafe(
      'ALTER TABLE "' + tableName + '" ADD COLUMN "' + columnName + '" ' + additions[columnName]
    );
    if (columnName === "updatedAt") {
      await tx.$executeRawUnsafe(
        'UPDATE "' + tableName + '" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "updatedAt" IS NULL'
      );
    }
  }
}

async function migrateSupportSchema(client) {
  await client.$transaction(
    async (tx) => {
      const tableNames = await getTableNames(tx);
      const missingBaseTables = REQUIRED_BASE_TABLES.filter((name) => !tableNames.has(name));
      if (missingBaseTables.length) {
        throw new Error(
          "Base SQLite table(s) are missing: " + missingBaseTables.join(", ") +
          ". Refusing to create or replace a database automatically."
        );
      }

      const faqColumns = await getTableColumns(tx, "Faq");
      if (!faqColumns.has("category")) {
        await tx.$executeRawUnsafe(
          'ALTER TABLE "Faq" ADD COLUMN "category" TEXT NOT NULL DEFAULT \'GENERAL\''
        );
      }

      // Region boundary sketch (GeoJSON Polygon) — additive nullable column.
      // Only when the Region table already exists; fresh databases are created
      // by prisma db push with the column included. Never touches any other
      // table or column (Property.lat/lng stay exactly as they are).
      const regionColumns = await getTableColumns(tx, "Region");
      if (regionColumns.has("geoStatus") && !regionColumns.has("boundaryGeoJson")) {
        await tx.$executeRawUnsafe('ALTER TABLE "Region" ADD COLUMN "boundaryGeoJson" TEXT');
      }

      for (const statement of CREATE_TABLES) {
        await tx.$executeRawUnsafe(statement);
      }
      for (const tableName of Object.keys(REQUIRED_COLUMNS)) {
        await ensureAddableColumns(tx, tableName);
      }
      for (const statement of CREATE_INDEXES) {
        await tx.$executeRawUnsafe(statement);
      }

      const after = await inspectSupportSchema(tx);
      if (!after.ready) {
        throw new Error("Support schema migration is incomplete: " + JSON.stringify(after));
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  return inspectSupportSchema(client);
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function createSafetyBackup(databasePath, tag = "pre-support-schema-v1") {
  const backupDirectory = path.join(path.dirname(databasePath), "backups");
  const backupPath = path.join(
    backupDirectory,
    path.basename(databasePath) + "." + tag + ".bak"
  );
  const manifestPath = backupPath + ".manifest.json";

  if (await pathExists(manifestPath)) {
    const existing = await fs.stat(backupPath).catch(() => null);
    if (existing && existing.size > 0) return { path: backupPath, created: false };
    throw new Error("A previous backup manifest exists but the database backup is missing or empty: " + backupPath);
  }

  const sources = [databasePath, databasePath + "-wal", databasePath + "-journal"];
  const existingSources = [];
  for (const source of sources) {
    if (await pathExists(source)) {
      const stats = await fs.stat(source);
      existingSources.push({ source, size: stats.size, suffix: source.slice(databasePath.length) });
    }
  }

  const mainFile = existingSources.find((item) => item.suffix === "");
  if (!mainFile || mainFile.size <= 0) {
    throw new Error("The configured SQLite database is missing or empty; no schema changes were applied.");
  }

  await fs.mkdir(backupDirectory, { recursive: true });

  if (typeof fs.statfs === "function") {
    const disk = await fs.statfs(backupDirectory).catch(() => null);
    const requiredBytes = existingSources.reduce((sum, item) => sum + item.size, 0);
    if (disk && disk.bavail * disk.bsize < requiredBytes * 1.1) {
      throw new Error("Insufficient free disk space for the pre-migration SQLite backup. No schema changes were applied.");
    }
  }

  const temporaryFiles = [];
  try {
    for (const item of existingSources) {
      const temporaryPath = backupPath + ".tmp" + item.suffix;
      await fs.copyFile(item.source, temporaryPath);
      const copied = await fs.stat(temporaryPath);
      if (copied.size !== item.size) throw new Error("SQLite backup verification failed for " + item.source);
      temporaryFiles.push({ temporaryPath, finalPath: backupPath + item.suffix });
    }

    for (const item of temporaryFiles) {
      await fs.rename(item.temporaryPath, item.finalPath);
    }

    const manifest = {
      createdAt: new Date().toISOString(),
      sourceDatabase: databasePath,
      backupDatabase: backupPath,
      sidecars: existingSources.filter((item) => item.suffix).map((item) => backupPath + item.suffix),
      note: "Created automatically before an additive VillaSento schema migration.",
    };
    const manifestTemp = manifestPath + ".tmp";
    await fs.writeFile(manifestTemp, JSON.stringify(manifest, null, 2), "utf8");
    await fs.rename(manifestTemp, manifestPath);

    return { path: backupPath, created: true };
  } catch (error) {
    for (const item of temporaryFiles) {
      await fs.rm(item.temporaryPath, { force: true }).catch(() => {});
    }
    throw error;
  }
}

async function bootstrapProductionServer() {
  const appRoot = path.resolve(__dirname);
  process.chdir(appRoot);
  process.env.NODE_ENV = "production";

  const configuredUrl = await readDatabaseUrl(appRoot);
  const normalized = normalizeSqliteDatabaseUrl(configuredUrl, appRoot);
  process.env.DATABASE_URL = normalized.url;

  const databaseStats = await fs.stat(normalized.filePath).catch(() => null);
  if (!databaseStats || !databaseStats.isFile() || databaseStats.size <= 0) {
    // Fresh-host first boot. Safe and explicit by construction:
    //  1) The packaging script (--with-db) can ship a SCHEMA-ONLY seed at
    //     <dbDir>/custom.db.fresh-seed (built by prisma db push on the build
    //     machine, zero user rows). When the database file itself is missing
    //     AND VILASENTO_ALLOW_FRESH_DB=true, that seed is activated. An
    //     existing host — db/custom.db present — never reaches this branch,
    //     so extraction can never touch production data.
    //  2) Otherwise startup aborts with guidance; a missing production
    //     database file is never silently replaced by an empty site.
    if (process.env.VILASENTO_ALLOW_FRESH_DB === "true") {
      const seedPath = path.join(path.dirname(normalized.filePath), "custom.db.fresh-seed");
      const seedStats = await fs.stat(seedPath).catch(() => null);
      if (seedStats && seedStats.isFile() && seedStats.size > 0) {
        await fs.mkdir(path.dirname(normalized.filePath), { recursive: true });
        await fs.copyFile(seedPath, normalized.filePath);
        console.log(
          "[VILASENTO_DB_BOOTSTRAP] Fresh-host first boot: schema-only seed activated at " +
          normalized.filePath + ". Delete VILASENTO_ALLOW_FRESH_DB after this first successful boot."
        );
      } else {
        throw new Error(
          "VILASENTO_ALLOW_FRESH_DB=true but no schema seed found at " + seedPath +
          ". Rebuild the deploy package with --with-db (node scripts/package-deploy.mjs --with-db) " +
          "so it carries db/custom.db.fresh-seed, or restore your db/custom.db backup."
        );
      }
    } else {
      throw new Error(
        "Configured SQLite database file does not exist or is empty: " + normalized.filePath +
        ". Startup refused to create or replace a database. For a brand-new host: extract a " +
        "package built with --with-db and set VILASENTO_ALLOW_FRESH_DB=true once. For an " +
        "existing host: restore your db/custom.db backup."
      );
    }
  }

  const { PrismaClient, Prisma } = require("@prisma/client");
  const actualVersion = Prisma && Prisma.prismaVersion && Prisma.prismaVersion.client;
  if (actualVersion !== EXPECTED_PRISMA_VERSION) {
    throw new Error(
      "Prisma Client version mismatch: expected " + EXPECTED_PRISMA_VERSION +
      ", found " + (actualVersion || "unknown") +
      ". Upload a complete standalone package; do not run Prisma commands on the host."
    );
  }

  let client = new PrismaClient({ log: ["error"] });
  let status;
  try {
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    status = await inspectSupportSchema(client);
  } finally {
    await client.$disconnect().catch(() => {});
  }

  if (status.ready) {
    console.log("[VILASENTO_DB_BOOTSTRAP] SQLite path verified; support schema is ready.");
  } else {
    const backup = await createSafetyBackup(normalized.filePath);
    console.log(
      "[VILASENTO_DB_BOOTSTRAP] Schema is incomplete; safety backup " +
      (backup.created ? "created" : "already exists") + " at " + backup.path
    );

    client = new PrismaClient({ log: ["error"] });
    try {
      await client.$connect();
      await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
      const finalStatus = await migrateSupportSchema(client);
      if (!finalStatus.ready) {
        throw new Error("Support schema remains incomplete: " + JSON.stringify(finalStatus));
      }
    } finally {
      await client.$disconnect().catch(() => {});
    }

    console.log("[VILASENTO_DB_BOOTSTRAP] Support tables and Faq.category are ready.");
  }

  // ── Core listing image compatibility (required for Prisma listing reads) ──
  // Public listing pages select PropertyImage.alt during static generation.
  // Unlike optional integrations, this migration is mandatory and must fail
  // fast with a clear error if the core table cannot be safely repaired.
  client = new PrismaClient({ log: ["error"] });
  try {
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const imageSchemaResult = await ensurePropertyImageSchema(client, normalized.filePath);
    if (imageSchemaResult.migrated) {
      console.log("[VILASENTO_DB_BOOTSTRAP] PropertyImage.alt is ready.");
    }
  } finally {
    await client.$disconnect().catch(() => {});
  }


  // Mandatory additive financial schema. Existing legacy Payment/Refund rows are never rewritten.
  client = new PrismaClient({ log: ["error"] });
  try {
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const result = await ensureFinancialSchema(client, normalized.filePath);
    if (result.migrated) console.log("[VILASENTO_DB_BOOTSTRAP] Wallet and FinancialPayment schema ready.");
  } finally {
    await client.$disconnect().catch(() => {});
  }

  // ── Property boundary columns (additive, idempotent, optional) ──
  // Map platform: approximate user-drawn boundary. Failure here must NOT
  // prevent booting — the boundary feature degrades gracefully this boot.
  try {
    client = new PrismaClient({ log: ["error"] });
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const boundaryResult = await ensurePropertyBoundarySchema(client, normalized.filePath);
    if (boundaryResult.migrated) {
      console.log("[VILASENTO_DB_BOOTSTRAP] Property boundary columns are ready.");
    }
  } catch (error) {
    console.error("[VILASENTO_DB_BOOTSTRAP] Property boundary schema bootstrap failed — boundary feature disabled this boot:", error && error.message ? error.message : error);
  } finally {
    await client.$disconnect().catch(() => {});
  }

  // ── Messenger-bot tables (additive, idempotent) ──
  // A failure here must NOT prevent the site from booting; bots degrade.
  try {
    client = new PrismaClient({ log: ["error"] });
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const botResult = await ensureBotSchema(client, normalized.filePath);
    if (botResult.migrated) {
      console.log("[VILASENTO_DB_BOOTSTRAP] Bot tables (Bale/Telegram) are ready.");
    }
  } catch (error) {
    console.error("[VILASENTO_DB_BOOTSTRAP] Bot schema bootstrap failed — messenger bots disabled this boot:", error && error.message ? error.message : error);
  } finally {
    await client.$disconnect().catch(() => {});
  }

  // ── Trust & Verification tables (Phase 1, additive, idempotent) ──
  // A failure here must NOT prevent the site from booting; trust features degrade.
  try {
    client = new PrismaClient({ log: ["error"] });
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const trustResult = await ensureTrustSchema(client, normalized.filePath);
    if (trustResult.migrated) {
      console.log("[VILASENTO_DB_BOOTSTRAP] Trust & verification schema is ready.");
    }
  } catch (error) {
    console.error("[VILASENTO_DB_BOOTSTRAP] Trust schema bootstrap failed — trust features disabled this boot:", error && error.message ? error.message : error);
  } finally {
    await client.$disconnect().catch(() => {});
  }


  // ── Growth tables (Phases 2 & 5, additive, idempotent) ──
  // A failure here must NOT prevent the site from booting; growth features degrade.
  try {
    client = new PrismaClient({ log: ["error"] });
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const growthResult = await ensureGrowthSchema(client, normalized.filePath);
    if (growthResult.migrated) {
      console.log("[VILASENTO_DB_BOOTSTRAP] Growth schema (Hunter/requests/loyalty) is ready.");
    }
  } catch (error) {
    console.error("[VILASENTO_DB_BOOTSTRAP] Growth schema bootstrap failed — new discovery features disabled this boot:", error && error.message ? error.message : error);
  } finally {
    await client.$disconnect().catch(() => {});
  }
  // ── AI SEO Autopilot tables (additive, idempotent) ──
  // The audit engine is read-only against public pages. Its history tables
  // are added only after a safety backup and never replace the production DB.
  try {
    client = new PrismaClient({ log: ["error"] });
    await client.$connect();
    await client.$queryRawUnsafe("PRAGMA busy_timeout = 30000");
    const seoResult = await ensureSeoAutopilotSchema(client, normalized.filePath);
    if (seoResult.migrated) {
      console.log("[VILASENTO_DB_BOOTSTRAP] AI SEO Autopilot tables are ready.");
    }
  } catch (error) {
    console.error("[VILASENTO_DB_BOOTSTRAP] SEO Autopilot schema bootstrap failed — SEO audit history disabled this boot:", error && error.message ? error.message : error);
  } finally {
    await client.$disconnect().catch(() => {});
  }

  return { migrated: true, databasePath: normalized.filePath };
}

/**
 * Additive compatibility migration for the core listing image schema.
 *
 * Older production SQLite databases may predate PropertyImage.alt even though
 * the generated Prisma Client selects it during listing-page prerendering.
 * Add the TEXT column with an empty-string default while preserving every
 * existing image row. This is a core schema requirement, so failures abort the
 * build instead of being swallowed like optional feature migrations.
 */
async function ensurePropertyImageSchema(client, databasePath) {
  const tableNames = await getTableNames(client);
  if (!tableNames.has("PropertyImage")) {
    throw new Error(
      'Required core table "PropertyImage" is missing. Restore or repair the application database before building; no schema change was attempted.'
    );
  }

  if (await columnExists(client, "PropertyImage", "alt")) {
    return { migrated: false };
  }

  const backup = await createSafetyBackup(databasePath, "pre-property-image-alt-v1");
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] PropertyImage.alt is missing; safety backup " +
      (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(
    async (tx) => {
      // Re-check inside the transaction so concurrent bootstraps do not try
      // to add the same column twice.
      if (!(await columnExists(tx, "PropertyImage", "alt"))) {
        await tx.$executeRawUnsafe(
          "ALTER TABLE \"PropertyImage\" ADD COLUMN \"alt\" TEXT NOT NULL DEFAULT ''"
        );
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  if (!(await columnExists(client, "PropertyImage", "alt"))) {
    throw new Error('PropertyImage schema migration is incomplete: missing "PropertyImage"."alt"');
  }

  return { migrated: true };
}

/**
 * Additive migration for the map platform: Property.boundaryGeoJson +
 * Property.boundaryAreaM2. Never touches Property.lat/lng or any existing
 * row; backed up first; idempotent. This is an OPTIONAL feature migration:
 * callers treat a failure as "boundary feature disabled this boot".
 */
async function ensurePropertyBoundarySchema(client, databasePath) {
  const tableNames = await getTableNames(client);
  if (!tableNames.has("Property")) {
    console.error('[VILASENTO_DB_BOOTSTRAP] Core table "Property" is missing; skipping boundary columns.');
    return { migrated: false };
  }

  const geoMissing = !(await columnExists(client, "Property", "boundaryGeoJson"));
  const areaMissing = !(await columnExists(client, "Property", "boundaryAreaM2"));
  if (!geoMissing && !areaMissing) return { migrated: false };

  const backup = await createSafetyBackup(databasePath, "pre-property-boundary-v1");
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] Property boundary columns missing; safety backup " +
      (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(
    async (tx) => {
      // Re-check inside the transaction so concurrent bootstraps do not try
      // to add the same column twice.
      if (!(await columnExists(tx, "Property", "boundaryGeoJson"))) {
        await tx.$executeRawUnsafe('ALTER TABLE "Property" ADD COLUMN "boundaryGeoJson" TEXT');
      }
      if (!(await columnExists(tx, "Property", "boundaryAreaM2"))) {
        await tx.$executeRawUnsafe('ALTER TABLE "Property" ADD COLUMN "boundaryAreaM2" REAL');
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  if (!(await columnExists(client, "Property", "boundaryGeoJson")) || !(await columnExists(client, "Property", "boundaryAreaM2"))) {
    throw new Error('Property boundary migration is incomplete: missing "Property"."boundaryGeoJson"/"boundaryAreaM2"');
  }

  return { migrated: true };
}

/**
 * Additive growth schema migration (Phases 2 & 5).
 * Creates SavedSearch, PropertyRequest(+Offer), ReferralAccount(+Ledger) and the
 * AgentProfile.slug + BotChatBinding.digestOptIn columns when missing.
 * Backed up first; idempotent; never rewrites existing rows.
 */
async function ensureGrowthSchema(client, databasePath) {
  const tableNames = await getTableNames(client);
  const missingTables = GROWTH_TABLE_NAMES.filter((name) => !tableNames.has(name));
  const slugMissing = tableNames.has("AgentProfile")
    ? !(await columnExists(client, "AgentProfile", "slug"))
    : false;
  const digestMissing = tableNames.has("BotChatBinding")
    ? !(await columnExists(client, "BotChatBinding", "digestOptIn"))
    : false;
  const referredByMissing = tableNames.has("ReferralAccount")
    ? !(await columnExists(client, "ReferralAccount", "referredById"))
    : false;
  if (!missingTables.length && !slugMissing && !digestMissing && !referredByMissing) return { migrated: false };

  const backup = await createSafetyBackup(databasePath, "pre-growth-schema-v1");
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] Growth schema is incomplete (missing: " +
      [
        missingTables.join(", ") || "-",
        slugMissing ? "AgentProfile.slug" : "",
        digestMissing ? "BotChatBinding.digestOptIn" : "",
      ].filter(Boolean).join(", ") +
      "); safety backup " + (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(
    async (tx) => {
      for (const statement of GROWTH_TABLES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
      // Re-evaluate the additive columns AFTER table creation: a table that
      // did not exist before this migration is created here with its base
      // shape only, so the ALTERs must run against the post-create state.
      // (Pre-existing tables keep the flags computed above.)
      const slugNeeded = slugMissing || !(await columnExists(tx, "AgentProfile", "slug"));
      const digestNeeded = digestMissing || !(await columnExists(tx, "BotChatBinding", "digestOptIn"));
      const referredByNeeded = referredByMissing || !(await columnExists(tx, "ReferralAccount", "referredById"));
      if (slugNeeded) {
        await tx.$executeRawUnsafe('ALTER TABLE "AgentProfile" ADD COLUMN "slug" TEXT');
      }
      if (digestNeeded) {
        await tx.$executeRawUnsafe('ALTER TABLE "BotChatBinding" ADD COLUMN "digestOptIn" BOOLEAN NOT NULL DEFAULT false');
      }
      if (referredByNeeded) {
        await tx.$executeRawUnsafe('ALTER TABLE "ReferralAccount" ADD COLUMN "referredById" TEXT');
      }
      for (const statement of GROWTH_INDEXES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  const after = await getTableNames(client);
  const stillMissing = GROWTH_TABLE_NAMES.filter((name) => !after.has(name));
  if (stillMissing.length) {
    throw new Error("Growth schema migration is incomplete: missing " + stillMissing.join(", "));
  }
  // Verify the additive columns as well — table presence alone is not enough
  // (see the post-create re-check above).
  for (const [tableName, columnName] of [
    ["AgentProfile", "slug"],
    ["BotChatBinding", "digestOptIn"],
    ["ReferralAccount", "referredById"],
  ]) {
    if (after.has(tableName) && !(await columnExists(client, tableName, columnName))) {
      throw new Error('Growth schema migration is incomplete: missing "' + tableName + '"."' + columnName + '"');
    }
  }
  return { migrated: true };
}


const FINANCIAL_TABLES_SQL = [
  'CREATE TABLE IF NOT EXISTS "Wallet" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "balance" INTEGER NOT NULL DEFAULT 0, ' +
    '"currency" TEXT NOT NULL DEFAULT \'IRT\', "status" TEXT NOT NULL DEFAULT \'ACTIVE\', ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "Wallet_userId_key" UNIQUE ("userId"), ' +
    'CONSTRAINT "Wallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "FinancialPayment" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "bookingId" TEXT, "amount" INTEGER NOT NULL, ' +
    '"currency" TEXT NOT NULL DEFAULT \'IRT\', "purpose" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT \'PENDING\', ' +
    '"gateway" TEXT NOT NULL DEFAULT \'ZARINPAL\', "authority" TEXT, "refId" TEXT, "providerCode" INTEGER, ' +
    '"providerMessage" TEXT, "failureReason" TEXT, "idempotencyKey" TEXT NOT NULL, "refundedAmount" INTEGER NOT NULL DEFAULT 0, ' +
    '"verifiedAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "FinancialPayment_authority_key" UNIQUE ("authority"), ' +
    'CONSTRAINT "FinancialPayment_idempotencyKey_key" UNIQUE ("idempotencyKey"), ' +
    'CONSTRAINT "FinancialPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "FinancialPayment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE RESTRICT ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "WalletTransaction" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "walletId" TEXT NOT NULL, "userId" TEXT NOT NULL, "type" TEXT NOT NULL, ' +
    '"creditAmount" INTEGER NOT NULL DEFAULT 0, "debitAmount" INTEGER NOT NULL DEFAULT 0, ' +
    '"balanceBefore" INTEGER NOT NULL, "balanceAfter" INTEGER NOT NULL, "currency" TEXT NOT NULL DEFAULT \'IRT\', ' +
    '"status" TEXT NOT NULL DEFAULT \'POSTED\', "financialPaymentId" TEXT, "bookingId" TEXT, ' +
    '"description" TEXT NOT NULL, "idempotencyKey" TEXT NOT NULL, "createdById" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "WalletTransaction_idempotencyKey_key" UNIQUE ("idempotencyKey"), ' +
    'CONSTRAINT "WalletTransaction_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "WalletTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "WalletTransaction_financialPaymentId_fkey" FOREIGN KEY ("financialPaymentId") REFERENCES "FinancialPayment" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "WalletTransaction_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE RESTRICT ON UPDATE CASCADE' +
  ')',
];
const FINANCIAL_INDEXES_SQL = [
  'CREATE INDEX IF NOT EXISTS "Wallet_status_idx" ON "Wallet" ("status")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_userId_createdAt_idx" ON "FinancialPayment" ("userId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_bookingId_status_idx" ON "FinancialPayment" ("bookingId", "status")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_purpose_status_createdAt_idx" ON "FinancialPayment" ("purpose", "status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_status_createdAt_idx" ON "FinancialPayment" ("status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_walletId_createdAt_idx" ON "WalletTransaction" ("walletId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_userId_createdAt_idx" ON "WalletTransaction" ("userId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_financialPaymentId_idx" ON "WalletTransaction" ("financialPaymentId")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_bookingId_idx" ON "WalletTransaction" ("bookingId")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_type_status_createdAt_idx" ON "WalletTransaction" ("type", "status", "createdAt")',
];
const FINANCIAL_TABLE_NAMES = ["Wallet", "FinancialPayment", "WalletTransaction"];
const FINANCIAL_EXPECTED_COLUMNS = {
  Wallet: ["id", "userId", "balance", "currency", "status", "createdAt", "updatedAt"],
  FinancialPayment: [
    "id", "userId", "bookingId", "amount", "currency", "purpose", "status", "gateway",
    "authority", "refId", "providerCode", "providerMessage", "failureReason", "idempotencyKey",
    "refundedAmount", "verifiedAt", "createdAt", "updatedAt",
  ],
  WalletTransaction: [
    "id", "walletId", "userId", "type", "creditAmount", "debitAmount", "balanceBefore",
    "balanceAfter", "currency", "status", "financialPaymentId", "bookingId", "description",
    "idempotencyKey", "createdById", "createdAt",
  ],
};

// These fields cannot be safely reconstructed when absent from a populated legacy
// table. Bootstrap must stop rather than inventing ownership, amount or ledger values.
const FINANCIAL_REQUIRED_COLUMNS = {
  Wallet: ["id", "userId", "balance"],
  FinancialPayment: ["id", "userId", "amount", "purpose", "status", "gateway", "refundedAmount"],
  WalletTransaction: [
    "id", "walletId", "userId", "type", "creditAmount", "debitAmount",
    "balanceBefore", "balanceAfter", "description",
  ],
};

// Only additive fields whose meaning is safe to backfill are eligible for automatic repair.
const FINANCIAL_ADDITIVE_COLUMNS = {
  Wallet: {
    balance: "INTEGER NOT NULL DEFAULT 0",
    currency: "TEXT NOT NULL DEFAULT 'IRT'",
    status: "TEXT NOT NULL DEFAULT 'ACTIVE'",
    createdAt: "DATETIME",
    updatedAt: "DATETIME",
  },
  FinancialPayment: {
    bookingId: "TEXT",
    currency: "TEXT NOT NULL DEFAULT 'IRT'",
    status: "TEXT NOT NULL DEFAULT 'PENDING'",
    authority: "TEXT",
    refId: "TEXT",
    providerCode: "INTEGER",
    providerMessage: "TEXT",
    failureReason: "TEXT",
    idempotencyKey: "TEXT",
    refundedAmount: "INTEGER NOT NULL DEFAULT 0",
    verifiedAt: "DATETIME",
    createdAt: "DATETIME",
    updatedAt: "DATETIME",
  },
  WalletTransaction: {
    creditAmount: "INTEGER NOT NULL DEFAULT 0",
    debitAmount: "INTEGER NOT NULL DEFAULT 0",
    currency: "TEXT NOT NULL DEFAULT 'IRT'",
    status: "TEXT NOT NULL DEFAULT 'POSTED'",
    financialPaymentId: "TEXT",
    bookingId: "TEXT",
    idempotencyKey: "TEXT",
    createdById: "TEXT",
    createdAt: "DATETIME",
  },
};

const FINANCIAL_TABLES_SQL = [
  'CREATE TABLE IF NOT EXISTS "Wallet" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "balance" INTEGER NOT NULL DEFAULT 0, ' +
    '"currency" TEXT NOT NULL DEFAULT \'IRT\', "status" TEXT NOT NULL DEFAULT \'ACTIVE\', ' +
    '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "Wallet_userId_key" UNIQUE ("userId"), ' +
    'CONSTRAINT "Wallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "FinancialPayment" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "bookingId" TEXT, "amount" INTEGER NOT NULL, ' +
    '"currency" TEXT NOT NULL DEFAULT \'IRT\', "purpose" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT \'PENDING\', ' +
    '"gateway" TEXT NOT NULL DEFAULT \'ZARINPAL\', "authority" TEXT, "refId" TEXT, "providerCode" INTEGER, ' +
    '"providerMessage" TEXT, "failureReason" TEXT, "idempotencyKey" TEXT NOT NULL, "refundedAmount" INTEGER NOT NULL DEFAULT 0, ' +
    '"verifiedAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL, ' +
    'CONSTRAINT "FinancialPayment_authority_key" UNIQUE ("authority"), ' +
    'CONSTRAINT "FinancialPayment_idempotencyKey_key" UNIQUE ("idempotencyKey"), ' +
    'CONSTRAINT "FinancialPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "FinancialPayment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE RESTRICT ON UPDATE CASCADE' +
  ')',
  'CREATE TABLE IF NOT EXISTS "WalletTransaction" (' +
    '"id" TEXT NOT NULL PRIMARY KEY, "walletId" TEXT NOT NULL, "userId" TEXT NOT NULL, "type" TEXT NOT NULL, ' +
    '"creditAmount" INTEGER NOT NULL DEFAULT 0, "debitAmount" INTEGER NOT NULL DEFAULT 0, ' +
    '"balanceBefore" INTEGER NOT NULL, "balanceAfter" INTEGER NOT NULL, "currency" TEXT NOT NULL DEFAULT \'IRT\', ' +
    '"status" TEXT NOT NULL DEFAULT \'POSTED\', "financialPaymentId" TEXT, "bookingId" TEXT, ' +
    '"description" TEXT NOT NULL, "idempotencyKey" TEXT NOT NULL, "createdById" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
    'CONSTRAINT "WalletTransaction_idempotencyKey_key" UNIQUE ("idempotencyKey"), ' +
    'CONSTRAINT "WalletTransaction_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "WalletTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "WalletTransaction_financialPaymentId_fkey" FOREIGN KEY ("financialPaymentId") REFERENCES "FinancialPayment" ("id") ON DELETE RESTRICT ON UPDATE CASCADE, ' +
    'CONSTRAINT "WalletTransaction_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE RESTRICT ON UPDATE CASCADE' +
  ')',
];

const FINANCIAL_INDEXES_SQL = [
  'CREATE UNIQUE INDEX IF NOT EXISTS "Wallet_userId_key" ON "Wallet" ("userId")',
  'CREATE INDEX IF NOT EXISTS "Wallet_status_idx" ON "Wallet" ("status")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "FinancialPayment_authority_key" ON "FinancialPayment" ("authority")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "FinancialPayment_idempotencyKey_key" ON "FinancialPayment" ("idempotencyKey")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_userId_createdAt_idx" ON "FinancialPayment" ("userId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_bookingId_status_idx" ON "FinancialPayment" ("bookingId", "status")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_purpose_status_createdAt_idx" ON "FinancialPayment" ("purpose", "status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "FinancialPayment_status_createdAt_idx" ON "FinancialPayment" ("status", "createdAt")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "WalletTransaction_idempotencyKey_key" ON "WalletTransaction" ("idempotencyKey")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_walletId_createdAt_idx" ON "WalletTransaction" ("walletId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_userId_createdAt_idx" ON "WalletTransaction" ("userId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_financialPaymentId_idx" ON "WalletTransaction" ("financialPaymentId")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_bookingId_idx" ON "WalletTransaction" ("bookingId")',
  'CREATE INDEX IF NOT EXISTS "WalletTransaction_type_status_createdAt_idx" ON "WalletTransaction" ("type", "status", "createdAt")',
];

async function ensureFinancialSchema(client, databasePath) {
  const currentTables = await getTableNames(client);
  const missingTables = FINANCIAL_TABLE_NAMES.filter((name) => !currentTables.has(name));
  const missingColumns = {};
  const unsafeMissingColumns = [];

  for (const tableName of FINANCIAL_TABLE_NAMES) {
    if (!currentTables.has(tableName)) continue;
    const columns = await getTableColumns(client, tableName);
    const missing = FINANCIAL_EXPECTED_COLUMNS[tableName].filter((name) => !columns.has(name));
    if (missing.length) missingColumns[tableName] = missing;
    for (const columnName of missing) {
      if (!Object.prototype.hasOwnProperty.call(FINANCIAL_ADDITIVE_COLUMNS[tableName], columnName)) {
        unsafeMissingColumns.push(tableName + "." + columnName);
      }
    }
    for (const columnName of FINANCIAL_REQUIRED_COLUMNS[tableName]) {
      if (!columns.has(columnName)) unsafeMissingColumns.push(tableName + "." + columnName);
    }
  }

  if (unsafeMissingColumns.length) {
    const details = [...new Set(unsafeMissingColumns)].join(", ");
    console.error("[VILASENTO_DB_BOOTSTRAP] Financial schema has non-reconstructable columns: " + details);
    throw new Error("Financial schema requires manual review; refusing to invent financial or ownership data for: " + details);
  }

  const hasAdditiveDrift = Object.values(missingColumns).some((columns) => columns.length > 0);
  if (!missingTables.length && !hasAdditiveDrift) {
    await client.$executeRawUnsafe(
      'INSERT OR IGNORE INTO "Wallet" ("id","userId","balance","currency","status","createdAt","updatedAt") ' +
      'SELECT \'wallet_\' || lower(hex(randomblob(16))), "id", 0, \'IRT\', \'ACTIVE\', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "User"'
    );
    for (const statement of FINANCIAL_INDEXES_SQL) await client.$executeRawUnsafe(statement);
    return { migrated: false, repairedColumns: [] };
  }

  const backup = await createSafetyBackup(databasePath, "pre-financial-schema-v2");
  const repairSummary = [
    ...missingTables.map((name) => "table:" + name),
    ...Object.entries(missingColumns).flatMap(([tableName, columns]) => columns.map((name) => tableName + "." + name)),
  ];
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] Financial schema repair required (" + repairSummary.join(", ") +
    "); safety backup " + (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(async (tx) => {
    // Creating all three tables is idempotent; existing tables and rows remain untouched.
    for (const statement of FINANCIAL_TABLES_SQL) await tx.$executeRawUnsafe(statement);

    for (const [tableName, columns] of Object.entries(missingColumns)) {
      for (const columnName of columns) {
        const definition = FINANCIAL_ADDITIVE_COLUMNS[tableName][columnName];
        await tx.$executeRawUnsafe(
          'ALTER TABLE "' + tableName + '" ADD COLUMN "' + columnName + '" ' + definition
        );
      }
    }

    // Fill only metadata/default fields. Legacy payment amounts, owners and ledger balances
    // are never guessed or rewritten.
    await tx.$executeRawUnsafe('UPDATE "Wallet" SET "createdAt" = CURRENT_TIMESTAMP WHERE "createdAt" IS NULL');
    await tx.$executeRawUnsafe('UPDATE "Wallet" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "updatedAt" IS NULL');
    await tx.$executeRawUnsafe(
      'UPDATE "FinancialPayment" SET "idempotencyKey" = \'legacy-financial-payment:\' || "id" ' +
      'WHERE "idempotencyKey" IS NULL OR trim("idempotencyKey") = \'\''
    );
    await tx.$executeRawUnsafe(
      'UPDATE "FinancialPayment" SET "createdAt" = CURRENT_TIMESTAMP WHERE "createdAt" IS NULL'
    );
    await tx.$executeRawUnsafe(
      'UPDATE "FinancialPayment" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "updatedAt" IS NULL'
    );
    await tx.$executeRawUnsafe(
      'UPDATE "WalletTransaction" SET "idempotencyKey" = \'legacy-wallet-transaction:\' || "id" ' +
      'WHERE "idempotencyKey" IS NULL OR trim("idempotencyKey") = \'\''
    );
    await tx.$executeRawUnsafe(
      'UPDATE "WalletTransaction" SET "createdAt" = CURRENT_TIMESTAMP WHERE "createdAt" IS NULL'
    );

    for (const statement of FINANCIAL_INDEXES_SQL) await tx.$executeRawUnsafe(statement);
    await tx.$executeRawUnsafe(
      'INSERT OR IGNORE INTO "Wallet" ("id","userId","balance","currency","status","createdAt","updatedAt") ' +
      'SELECT \'wallet_\' || lower(hex(randomblob(16))), "id", 0, \'IRT\', \'ACTIVE\', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "User"'
    );
  }, { maxWait: 30000, timeout: 60000 });

  const afterTables = await getTableNames(client);
  const stillMissingTables = FINANCIAL_TABLE_NAMES.filter((name) => !afterTables.has(name));
  const stillMissingColumns = [];
  for (const tableName of FINANCIAL_TABLE_NAMES) {
    if (!afterTables.has(tableName)) continue;
    const columns = await getTableColumns(client, tableName);
    for (const columnName of FINANCIAL_EXPECTED_COLUMNS[tableName]) {
      if (!columns.has(columnName)) stillMissingColumns.push(tableName + "." + columnName);
    }
  }
  if (stillMissingTables.length || stillMissingColumns.length) {
    throw new Error(
      "Financial schema repair incomplete; missing tables: " + stillMissingTables.join(", ") +
      "; missing columns: " + stillMissingColumns.join(", ")
    );
  }
  return { migrated: true, repairedColumns: repairSummary };
}

/**
 * Additive bot-schema migration (Bale + Telegram messenger integration).
 * Runs on every boot: CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS
 * are no-ops once applied, so re-running never rewrites or destroys data.
 */
async function ensureBotSchema(client, databasePath) {
  const tableNames = await getTableNames(client);
  const missing = BOT_TABLE_NAMES.filter((name) => !tableNames.has(name));
  if (!missing.length) return { migrated: false };

  const backup = await createSafetyBackup(databasePath, "pre-bot-schema-v1");
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] Bot schema is incomplete (missing: " +
    missing.join(", ") + "); safety backup " +
    (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(
    async (tx) => {
      for (const statement of BOT_TABLES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
      for (const statement of BOT_INDEXES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  const after = await getTableNames(client);
  const stillMissing = BOT_TABLE_NAMES.filter((name) => !after.has(name));
  if (stillMissing.length) {
    throw new Error("Bot schema migration is incomplete: missing " + stillMissing.join(", "));
  }
  return { migrated: true };
}

async function columnExists(client, tableName, columnName) {
  const rows = await client.$queryRawUnsafe('PRAGMA table_info("' + tableName + '")');
  return rows.some((row) => row.name === columnName);
}

/**
 * Additive trust/verification schema migration (Phase 1).
 * Creates PropertyVerification + VerificationEvent and the PropertyView.kind
 * column when missing. Backed up first; idempotent; never rewrites rows.
 */
async function ensureTrustSchema(client, databasePath) {
  const tableNames = await getTableNames(client);
  const missingTables = TRUST_TABLE_NAMES.filter((name) => !tableNames.has(name));
  const kindMissing = tableNames.has("PropertyView")
    ? !(await columnExists(client, "PropertyView", "kind"))
    : false;
  if (!missingTables.length && !kindMissing) return { migrated: false };

  const backup = await createSafetyBackup(databasePath, "pre-trust-schema-v1");
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] Trust schema is incomplete (missing: " +
      (missingTables.length ? missingTables.join(", ") : "-") +
      (kindMissing ? (missingTables.length ? ", " : "") + "PropertyView.kind" : "") +
      "); safety backup " + (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(
    async (tx) => {
      for (const statement of TRUST_TABLES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
      if (kindMissing) {
        await tx.$executeRawUnsafe('ALTER TABLE "PropertyView" ADD COLUMN "kind" TEXT NOT NULL DEFAULT \'VIEW\'');
      }
      for (const statement of TRUST_INDEXES_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  const after = await getTableNames(client);
  const stillMissing = TRUST_TABLE_NAMES.filter((name) => !after.has(name));
  if (stillMissing.length) {
    throw new Error("Trust schema migration is incomplete: missing " + stillMissing.join(", "));
  }
  if (!(await columnExists(client, "PropertyView", "kind"))) {
    throw new Error('Trust schema migration is incomplete: missing "PropertyView"."kind"');
  }
  return { migrated: true };
}



/**
 * Additive AI SEO Autopilot history schema.
 * All tables and indexes are safe to create repeatedly. An existing database
 * is backed up first; no public site content or existing rows are rewritten.
 *
 * Phase 1 (v1): SeoAuditRun + SeoFinding — audit history and findings.
 * Phase 2 (v2): SeoCrawlUrl + SeoFix — crawl coverage inventory and the
 * fix-proposal/auto-fix ledger. Each phase is independently idempotent.
 */
const SEO_AUTOPILOT_PHASES = [
  {
    label: "pre-seo-autopilot-v1",
    required: {
      SeoAuditRun: [
        "id", "idempotencyKey", "trigger", "status", "siteOrigin", "lockToken",
        "activeKey", "startedAt", "completedAt", "discoveredUrlCount",
        "fetchedPageCount", "findingCount", "errorCount", "summaryJson",
        "errorMessage", "createdAt", "updatedAt",
      ],
      SeoFinding: [
        "id", "fingerprint", "ruleId", "severity", "title", "description",
        "recommendation", "url", "evidenceJson", "status", "priorityScore",
        "priorityExplanation", "firstSeenAt", "lastSeenAt", "resolvedAt",
        "lastRunId", "createdAt", "updatedAt",
      ],
    },
    statements: [
      'CREATE TABLE IF NOT EXISTS "SeoAuditRun" (' +
        '"id" TEXT NOT NULL PRIMARY KEY, ' +
        '"idempotencyKey" TEXT NOT NULL, ' +
        '"trigger" TEXT NOT NULL DEFAULT \'MANUAL\', ' +
        '"status" TEXT NOT NULL DEFAULT \'RUNNING\', ' +
        '"siteOrigin" TEXT NOT NULL, ' +
        '"lockToken" TEXT NOT NULL, ' +
        '"activeKey" TEXT, ' +
        '"startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"completedAt" DATETIME, ' +
        '"discoveredUrlCount" INTEGER NOT NULL DEFAULT 0, ' +
        '"fetchedPageCount" INTEGER NOT NULL DEFAULT 0, ' +
        '"findingCount" INTEGER NOT NULL DEFAULT 0, ' +
        '"errorCount" INTEGER NOT NULL DEFAULT 0, ' +
        '"summaryJson" TEXT NOT NULL DEFAULT \'{}\', ' +
        '"errorMessage" TEXT, ' +
        '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
      ')',
      'CREATE TABLE IF NOT EXISTS "SeoFinding" (' +
        '"id" TEXT NOT NULL PRIMARY KEY, ' +
        '"fingerprint" TEXT NOT NULL, ' +
        '"ruleId" TEXT NOT NULL, ' +
        '"severity" TEXT NOT NULL, ' +
        '"title" TEXT NOT NULL, ' +
        '"description" TEXT NOT NULL, ' +
        '"recommendation" TEXT NOT NULL, ' +
        '"url" TEXT NOT NULL, ' +
        '"evidenceJson" TEXT NOT NULL DEFAULT \'{}\', ' +
        '"status" TEXT NOT NULL DEFAULT \'OPEN\', ' +
        '"priorityScore" INTEGER NOT NULL DEFAULT 0, ' +
        '"priorityExplanation" TEXT NOT NULL DEFAULT \'\', ' +
        '"firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"resolvedAt" DATETIME, ' +
        '"lastRunId" TEXT, ' +
        '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        'FOREIGN KEY ("lastRunId") REFERENCES "SeoAuditRun"("id") ON DELETE SET NULL' +
      ')',
      'CREATE UNIQUE INDEX IF NOT EXISTS "SeoAuditRun_idempotencyKey_key" ON "SeoAuditRun"("idempotencyKey")',
      'CREATE UNIQUE INDEX IF NOT EXISTS "SeoAuditRun_activeKey_key" ON "SeoAuditRun"("activeKey")',
      'CREATE INDEX IF NOT EXISTS "SeoAuditRun_status_startedAt_idx" ON "SeoAuditRun"("status", "startedAt")',
      'CREATE INDEX IF NOT EXISTS "SeoAuditRun_createdAt_idx" ON "SeoAuditRun"("createdAt")',
      'CREATE UNIQUE INDEX IF NOT EXISTS "SeoFinding_fingerprint_key" ON "SeoFinding"("fingerprint")',
      'CREATE INDEX IF NOT EXISTS "SeoFinding_status_priorityScore_idx" ON "SeoFinding"("status", "priorityScore")',
      'CREATE INDEX IF NOT EXISTS "SeoFinding_url_idx" ON "SeoFinding"("url")',
      'CREATE INDEX IF NOT EXISTS "SeoFinding_lastSeenAt_idx" ON "SeoFinding"("lastSeenAt")',
    ],
  },
  {
    label: "pre-seo-autopilot-v2",
    required: {
      SeoCrawlUrl: [
        "id", "url", "pathname", "priorityHint", "source", "isActive",
        "checkCount", "lastCheckedAt", "lastStatus", "lastCheckRunId",
        "lastFindingSeverities", "discoveredAt", "lastSeenInSitemapAt",
        "createdAt", "updatedAt",
      ],
      SeoFix: [
        "id", "dedupeKey", "ruleId", "url", "kind", "status", "targetType",
        "targetId", "title", "proposedValue", "originalValue", "explanation",
        "aiEnhanced", "validationJson", "runId", "appliedAt", "verifiedAt",
        "rolledBackAt", "createdAt", "updatedAt",
      ],
    },
    statements: [
      'CREATE TABLE IF NOT EXISTS "SeoCrawlUrl" (' +
        '"id" TEXT NOT NULL PRIMARY KEY, ' +
        '"url" TEXT NOT NULL, ' +
        '"pathname" TEXT NOT NULL, ' +
        '"priorityHint" INTEGER NOT NULL DEFAULT 0, ' +
        '"source" TEXT NOT NULL DEFAULT \'SITEMAP\', ' +
        '"isActive" BOOLEAN NOT NULL DEFAULT 1, ' +
        '"checkCount" INTEGER NOT NULL DEFAULT 0, ' +
        '"lastCheckedAt" DATETIME, ' +
        '"lastStatus" INTEGER, ' +
        '"lastCheckRunId" TEXT, ' +
        '"lastFindingSeverities" TEXT NOT NULL DEFAULT \'[]\', ' +
        '"discoveredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"lastSeenInSitemapAt" DATETIME, ' +
        '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
      ')',
      'CREATE TABLE IF NOT EXISTS "SeoFix" (' +
        '"id" TEXT NOT NULL PRIMARY KEY, ' +
        '"dedupeKey" TEXT NOT NULL, ' +
        '"ruleId" TEXT NOT NULL, ' +
        '"url" TEXT NOT NULL, ' +
        '"kind" TEXT NOT NULL DEFAULT \'NEEDS_REVIEW\', ' +
        '"status" TEXT NOT NULL DEFAULT \'PROPOSED\', ' +
        '"targetType" TEXT NOT NULL DEFAULT \'NONE\', ' +
        '"targetId" TEXT, ' +
        '"title" TEXT NOT NULL DEFAULT \'\', ' +
        '"proposedValue" TEXT NOT NULL DEFAULT \'\', ' +
        '"originalValue" TEXT NOT NULL DEFAULT \'\', ' +
        '"explanation" TEXT NOT NULL DEFAULT \'\', ' +
        '"aiEnhanced" BOOLEAN NOT NULL DEFAULT 0, ' +
        '"validationJson" TEXT NOT NULL DEFAULT \'{}\', ' +
        '"runId" TEXT, ' +
        '"appliedAt" DATETIME, ' +
        '"verifiedAt" DATETIME, ' +
        '"rolledBackAt" DATETIME, ' +
        '"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        '"updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP' +
      ')',
      'CREATE UNIQUE INDEX IF NOT EXISTS "SeoCrawlUrl_url_key" ON "SeoCrawlUrl"("url")',
      'CREATE INDEX IF NOT EXISTS "SeoCrawlUrl_lastCheckedAt_priorityHint_idx" ON "SeoCrawlUrl"("lastCheckedAt", "priorityHint")',
      'CREATE INDEX IF NOT EXISTS "SeoCrawlUrl_isActive_idx" ON "SeoCrawlUrl"("isActive")',
      'CREATE UNIQUE INDEX IF NOT EXISTS "SeoFix_dedupeKey_key" ON "SeoFix"("dedupeKey")',
      'CREATE INDEX IF NOT EXISTS "SeoFix_status_kind_createdAt_idx" ON "SeoFix"("status", "kind", "createdAt")',
      'CREATE INDEX IF NOT EXISTS "SeoFix_url_idx" ON "SeoFix"("url")',
    ],
  },
];

async function ensureSeoAutopilotPhase(client, databasePath, phase) {
  const tableNames = await getTableNames(client);
  const required = phase.required;
  const missingTables = Object.keys(required).filter((name) => !tableNames.has(name));
  const missingColumns = [];
  for (const [tableName, columns] of Object.entries(required)) {
    if (!tableNames.has(tableName)) continue;
    for (const column of columns) {
      if (!(await columnExists(client, tableName, column))) {
        missingColumns.push(tableName + "." + column);
      }
    }
  }

  if (!missingTables.length && !missingColumns.length) return { migrated: false };
  if (missingColumns.length) {
    throw new Error(
      "SEO Autopilot schema is partially present and requires manual review; missing columns: " +
      missingColumns.join(", ") + ". No destructive change was attempted."
    );
  }

  const backup = await createSafetyBackup(databasePath, phase.label);
  console.log(
    "[VILASENTO_DB_BOOTSTRAP] SEO Autopilot schema is incomplete (missing: " +
    missingTables.join(", ") + "); safety backup " +
    (backup.created ? "created" : "already exists") + " at " + backup.path
  );

  await client.$transaction(
    async (tx) => {
      for (const statement of phase.statements) {
        await tx.$executeRawUnsafe(statement);
      }
    },
    { maxWait: 30000, timeout: 60000 }
  );

  const after = await getTableNames(client);
  const stillMissing = Object.keys(required).filter((name) => !after.has(name));
  if (stillMissing.length) {
    throw new Error("SEO Autopilot schema migration is incomplete: missing " + stillMissing.join(", "));
  }
  for (const [tableName, columns] of Object.entries(required)) {
    for (const column of columns) {
      if (!(await columnExists(client, tableName, column))) {
        throw new Error('SEO Autopilot schema migration is incomplete: missing "' + tableName + '"."' + column + '"');
      }
    }
  }
  return { migrated: true };
}

async function ensureSeoAutopilotSchema(client, databasePath) {
  let migrated = false;
  for (const phase of SEO_AUTOPILOT_PHASES) {
    const result = await ensureSeoAutopilotPhase(client, databasePath, phase);
    migrated = migrated || result.migrated;
  }
  return { migrated };
}

module.exports = {
  bootstrapProductionServer,
  normalizeSqliteDatabaseUrl,
  inspectSupportSchema,
  migrateSupportSchema,
  ensureBotSchema,
  ensureTrustSchema,
  ensureSeoAutopilotSchema,
  ensurePropertyImageSchema,
  ensureFinancialSchema,
  createSafetyBackup,
};

// ── CLI entry ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Lets the additive, safety-backed-up schema bootstrap run standalone:
//   node scripts/production-bootstrap.cjs
// It is also wired into `npm run build`, so every production build migrates
// its own SQLite database BEFORE `next build` prerenders /sitemap.xml —
// a build can therefore never fail on an out-of-date database.
if (require.main === module) {
  // resolve the application root (parent of scripts/) and surface the same
  // .env priority chain readDatabaseUrl uses, without overriding real env vars
  const projectRoot = path.resolve(__dirname, "..");
  if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
    for (const fileName of [".env.production.local", ".env.local", ".env.production", ".env"]) {
      try {
        const contents = fs.readFileSync(path.join(projectRoot, fileName), "utf8");
        const match = /^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)\s*$/.exec(contents);
        if (match) {
          let value = match[1].trim();
          if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }
          if (value) { process.env.DATABASE_URL = value; break; }
        }
      } catch { continue; }
    }
  }
  bootstrapProductionServer()
    .then((result) => {
      console.log("[VILASENTO_DB_BOOTSTRAP] Ready: " + result.databasePath);
      process.exit(0);
    })
    .catch((error) => {
      console.error("[VILASENTO_DB_BOOTSTRAP] FAILED:", error && error.message ? error.message : error);
      process.exit(1);
    });
}
