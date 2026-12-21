import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const {
  normalizeSqliteDatabaseUrl,
  inspectSupportSchema,
  migrateSupportSchema,
  createSafetyBackup,
  ensurePropertyImageSchema,
} = require("../production-bootstrap.cjs");

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-support-migration-"));
const databasePath = path.join(tempRoot, "legacy.db");
const databaseUrl = "file:" + databasePath.replace(/\\/g, "/");
let client;

try {
  const normalized = normalizeSqliteDatabaseUrl("file:./db/custom.db", tempRoot);
  assert.equal(normalized.filePath, path.join(tempRoot, "db", "custom.db"));
  assert.equal(normalized.url, "file:" + path.join(tempRoot, "db", "custom.db"));

  // Simulate the existing production schema before the support feature:
  // User and Faq exist, but new support tables and Faq.category do not.
  client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await client.$connect();
  await client.$executeRawUnsafe(
    'CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY, "phone" TEXT NOT NULL)'
  );
  await client.$executeRawUnsafe(
    'CREATE TABLE "Faq" ("id" TEXT NOT NULL PRIMARY KEY, "question" TEXT NOT NULL, "answer" TEXT NOT NULL, "sort" INTEGER NOT NULL DEFAULT 0, "isActive" BOOLEAN NOT NULL DEFAULT 1)'
  );
  // Simulate the legacy listing image table before the alt-text column existed.
  await client.$executeRawUnsafe(
    'CREATE TABLE "PropertyImage" ("id" TEXT NOT NULL PRIMARY KEY, "propertyId" TEXT NOT NULL, "url" TEXT NOT NULL, "sort" INTEGER NOT NULL DEFAULT 0)'
  );
  await client.$executeRawUnsafe(
    'INSERT INTO "PropertyImage" ("id", "propertyId", "url") VALUES (?, ?, ?)',
    "image-1", "property-1", "/uploads/legacy-villa.jpg"
  );
  await client.$executeRawUnsafe(
    'INSERT INTO "User" ("id", "phone") VALUES (?, ?)', "user-1", "09120000000"
  );
  await client.$executeRawUnsafe(
    'INSERT INTO "Faq" ("id", "question", "answer") VALUES (?, ?, ?)',
    "faq-1", "سوال آزمایشی", "پاسخ آزمایشی"
  );
  await client.$disconnect();
  client = null;

  const backup = await createSafetyBackup(databasePath);
  assert.equal(backup.created, true);
  assert.ok((await fs.stat(backup.path)).size > 0);

  client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await client.$connect();

  const before = await inspectSupportSchema(client);
  assert.equal(before.ready, false);
  assert.ok(before.missingTables.includes("SupportAgent"));
  assert.deepEqual(before.missingColumns.Faq, ["category"]);

  const migrated = await migrateSupportSchema(client);
  assert.equal(migrated.ready, true);

  const faq = await client.faq.findUnique({
    where: { id: "faq-1" },
    select: { category: true },
  });
  assert.equal(faq.category, "GENERAL");

  // Add the missing column, preserve legacy rows, and apply the empty default.
  const imageMigration = await ensurePropertyImageSchema(client, databasePath);
  assert.equal(imageMigration.migrated, true);
  const imageColumns = await client.$queryRawUnsafe('PRAGMA table_info("PropertyImage")');
  assert.ok(imageColumns.some((column) => column.name === "alt"));
  const legacyImage = await client.$queryRawUnsafe(
    'SELECT "id", "propertyId", "url", "alt" FROM "PropertyImage" WHERE "id" = ?',
    "image-1"
  );
  assert.equal(legacyImage.length, 1);
  assert.equal(legacyImage[0].propertyId, "property-1");
  assert.equal(legacyImage[0].url, "/uploads/legacy-villa.jpg");
  assert.equal(legacyImage[0].alt, "");

  await client.$executeRawUnsafe(
    'INSERT INTO "PropertyImage" ("id", "propertyId", "url") VALUES (?, ?, ?)',
    "image-2", "property-2", "/uploads/new-villa.jpg"
  );
  const newImage = await client.$queryRawUnsafe(
    'SELECT "alt" FROM "PropertyImage" WHERE "id" = ?',
    "image-2"
  );
  assert.equal(newImage[0].alt, "");

  const repeatedImageMigration = await ensurePropertyImageSchema(client, databasePath);
  assert.equal(repeatedImageMigration.migrated, false);
  const imageCount = await client.$queryRawUnsafe('SELECT COUNT(*) AS count FROM "PropertyImage"');
  assert.equal(Number(imageCount[0].count), 2);
  assert.ok(
    (await fs.stat(path.join(tempRoot, "backups", "legacy.db.pre-property-image-alt-v1.bak"))).size > 0
  );

  await client.supportAgent.create({ data: { id: "agent-1", userId: "user-1" } });
  const conversation = await client.supportConversation.create({
    data: { id: "conversation-1", userId: "user-1", subject: "تست گفتگو" },
  });
  const message = await client.supportMessage.create({
    data: {
      id: "message-1",
      conversationId: conversation.id,
      senderId: "user-1",
      content: "پیام آزمایشی",
    },
  });

  assert.equal(message.conversationId, conversation.id);
  assert.equal(await client.supportAgent.count(), 1);
  assert.equal(await client.supportConversation.count(), 1);
  assert.equal(await client.supportMessage.count(), 1);

  // Running the migration twice must remain safe and preserve all rows.
  const repeated = await migrateSupportSchema(client);
  assert.equal(repeated.ready, true);
  assert.equal(await client.supportMessage.count(), 1);

  console.log("Production SQLite bootstrap regression tests passed.");
} finally {
  if (client) await client.$disconnect().catch(() => {});
  await fs.rm(tempRoot, { recursive: true, force: true });
}
