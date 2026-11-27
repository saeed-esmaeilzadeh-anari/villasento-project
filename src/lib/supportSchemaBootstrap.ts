type RawSqlClient = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

type NameRow = { name: string };

const globalForSupportSchema = globalThis as typeof globalThis & {
  __vilaSupportSchemaBootstrap?: Promise<void>;
};

const CREATE_STATEMENTS = [
  [
    'CREATE TABLE IF NOT EXISTS "SupportConversation" (',
    '  "id" TEXT NOT NULL PRIMARY KEY,',
    '  "userId" TEXT,',
    '  "guestToken" TEXT,',
    '  "guestName" TEXT,',
    '  "guestPhone" TEXT,',
    '  "assignedAgentId" TEXT,',
    '  "subject" TEXT NOT NULL DEFAULT \'\',',
    '  "category" TEXT NOT NULL DEFAULT \'OTHER\',',
    '  "status" TEXT NOT NULL DEFAULT \'NEW\',',
    '  "priority" TEXT NOT NULL DEFAULT \'NORMAL\',',
    '  "relatedEntityType" TEXT,',
    '  "relatedEntityId" TEXT,',
    '  "contextJson" TEXT NOT NULL DEFAULT \'\',',
    '  "unreadForAgent" INTEGER NOT NULL DEFAULT 0,',
    '  "unreadForUser" INTEGER NOT NULL DEFAULT 0,',
    '  "lastMessageAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  "firstResponseAt" DATETIME,',
    '  "closedAt" DATETIME,',
    '  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  "updatedAt" DATETIME NOT NULL,',
    '  CONSTRAINT "SupportConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,',
    '  CONSTRAINT "SupportConversation_assignedAgentId_fkey" FOREIGN KEY ("assignedAgentId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE',
    ')',
  ].join("\n"),
  [
    'CREATE TABLE IF NOT EXISTS "SupportMessage" (',
    '  "id" TEXT NOT NULL PRIMARY KEY,',
    '  "conversationId" TEXT NOT NULL,',
    '  "senderId" TEXT,',
    '  "senderType" TEXT NOT NULL DEFAULT \'USER\',',
    '  "messageType" TEXT NOT NULL DEFAULT \'TEXT\',',
    '  "content" TEXT NOT NULL DEFAULT \'\',',
    '  "fileUrl" TEXT,',
    '  "fileName" TEXT,',
    '  "fileSize" INTEGER,',
    '  "fileMime" TEXT,',
    '  "status" TEXT NOT NULL DEFAULT \'SENT\',',
    '  "deliveredAt" DATETIME,',
    '  "readAt" DATETIME,',
    '  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  CONSTRAINT "SupportMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,',
    '  CONSTRAINT "SupportMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE',
    ')',
  ].join("\n"),
  [
    'CREATE TABLE IF NOT EXISTS "SupportAgent" (',
    '  "id" TEXT NOT NULL PRIMARY KEY,',
    '  "userId" TEXT NOT NULL,',
    '  "availabilityStatus" TEXT NOT NULL DEFAULT \'OFFLINE\',',
    '  "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  CONSTRAINT "SupportAgent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE',
    ')',
  ].join("\n"),
];

const INDEX_STATEMENTS = [
  'CREATE INDEX IF NOT EXISTS "SupportConversation_userId_status_idx" ON "SupportConversation"("userId", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_guestToken_status_idx" ON "SupportConversation"("guestToken", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_assignedAgentId_status_idx" ON "SupportConversation"("assignedAgentId", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_status_lastMessageAt_idx" ON "SupportConversation"("status", "lastMessageAt")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_relatedEntityType_relatedEntityId_idx" ON "SupportConversation"("relatedEntityType", "relatedEntityId")',
  'CREATE INDEX IF NOT EXISTS "SupportConversation_category_status_idx" ON "SupportConversation"("category", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportMessage_conversationId_createdAt_idx" ON "SupportMessage"("conversationId", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "SupportMessage_senderType_status_idx" ON "SupportMessage"("senderType", "status")',
  'CREATE INDEX IF NOT EXISTS "SupportMessage_conversationId_senderType_status_idx" ON "SupportMessage"("conversationId", "senderType", "status")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "SupportAgent_userId_key" ON "SupportAgent"("userId")',
  'CREATE INDEX IF NOT EXISTS "SupportAgent_availabilityStatus_idx" ON "SupportAgent"("availabilityStatus")',
  'CREATE INDEX IF NOT EXISTS "SupportAgent_lastSeenAt_idx" ON "SupportAgent"("lastSeenAt")',
];

const REQUIRED_COLUMNS: Record<string, string[]> = {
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
  SupportAgent: ["id", "userId", "availabilityStatus", "lastSeenAt", "createdAt"],
};

async function tableExists(client: RawSqlClient, name: string): Promise<boolean> {
  const rows = await client.$queryRawUnsafe<NameRow[]>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    name,
  );
  return rows.length > 0;
}

async function tableColumns(client: RawSqlClient, table: string): Promise<Set<string>> {
  const safeName = table.replace(/"/g, '""');
  const rows = await client.$queryRawUnsafe<NameRow[]>(
    'PRAGMA table_info("' + safeName + '")',
  );
  return new Set(rows.map((row) => row.name));
}

async function applySupportSchema(client: RawSqlClient): Promise<void> {
  await client.$executeRawUnsafe("PRAGMA busy_timeout = 5000");

  if (!(await tableExists(client, "User"))) {
    throw new Error(
      "[SUPPORT_SCHEMA_BOOTSTRAP] The connected SQLite database does not contain the User table. Refusing to create a new/empty application database."
    );
  }

  // Older production databases have Faq but predate its category column.
  if (await tableExists(client, "Faq")) {
    const faqColumns = await tableColumns(client, "Faq");
    if (!faqColumns.has("category")) {
      await client.$executeRawUnsafe(
        'ALTER TABLE "Faq" ADD COLUMN "category" TEXT NOT NULL DEFAULT \'GENERAL\''
      );
      console.info("[SUPPORT_SCHEMA_BOOTSTRAP] Added missing Faq.category column.");
    }
  }

  for (const statement of CREATE_STATEMENTS) {
    await client.$executeRawUnsafe(statement);
  }

  for (const entry of Object.entries(REQUIRED_COLUMNS)) {
    const table = entry[0];
    const required = entry[1];
    const columns = await tableColumns(client, table);
    const missing = required.filter((column) => !columns.has(column));
    if (missing.length > 0) {
      throw new Error(
        "[SUPPORT_SCHEMA_BOOTSTRAP] Existing " + table +
        " table is incomplete; missing columns: " + missing.join(", ") +
        ". No existing records were dropped or rewritten."
      );
    }
  }

  for (const statement of INDEX_STATEMENTS) {
    await client.$executeRawUnsafe(statement);
  }

  console.info("[SUPPORT_SCHEMA_BOOTSTRAP] SupportAgent, SupportConversation and SupportMessage are ready.");
}

/** Idempotent, additive compatibility DDL; never drops or rewrites application data. */
export function ensureSupportSchema(client: RawSqlClient): Promise<void> {
  if (!globalForSupportSchema.__vilaSupportSchemaBootstrap) {
    globalForSupportSchema.__vilaSupportSchemaBootstrap = applySupportSchema(client).catch((error) => {
      globalForSupportSchema.__vilaSupportSchemaBootstrap = undefined;
      throw error;
    });
  }
  return globalForSupportSchema.__vilaSupportSchemaBootstrap;
}
