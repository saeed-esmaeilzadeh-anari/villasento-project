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
  ensureFinancialSchema,
} = require("./production-bootstrap.cjs");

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
    "faq-1", "سؤال آزمایشی", "پاسخ آزمایشی"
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

  // Verify that existing financial tables are inspected column-by-column.
  // This reproduces the failure mode where tables exist but recent Prisma fields do not.
  await client.$disconnect();
  client = null;

  const financialDatabasePath = path.join(tempRoot, "financial.db");
  const financialDatabaseUrl = "file:" + financialDatabasePath.replace(/\\\\/g, "/");
  client = new PrismaClient({ datasources: { db: { url: financialDatabaseUrl } } });
  await client.$connect();

  await client.$executeRawUnsafe('CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY, "phone" TEXT NOT NULL)');
  await client.$executeRawUnsafe('CREATE TABLE "Booking" ("id" TEXT NOT NULL PRIMARY KEY)');
  await client.$executeRawUnsafe(
    'CREATE TABLE "Wallet" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "balance" INTEGER NOT NULL DEFAULT 0)'
  );
  await client.$executeRawUnsafe(
    'CREATE TABLE "FinancialPayment" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "amount" INTEGER NOT NULL, "purpose" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT \'PENDING\', "gateway" TEXT NOT NULL, "refundedAmount" INTEGER NOT NULL DEFAULT 0)'
  );
  await client.$executeRawUnsafe(
    'CREATE TABLE "WalletTransaction" ("id" TEXT NOT NULL PRIMARY KEY, "walletId" TEXT NOT NULL, "userId" TEXT NOT NULL, "type" TEXT NOT NULL, "creditAmount" INTEGER NOT NULL DEFAULT 0, "debitAmount" INTEGER NOT NULL DEFAULT 0, "balanceBefore" INTEGER NOT NULL, "balanceAfter" INTEGER NOT NULL, "description" TEXT NOT NULL)'
  );
  await client.$executeRawUnsafe('INSERT INTO "User" ("id", "phone") VALUES (?, ?)', "financial-user-1", "09120000001");
  await client.$executeRawUnsafe('INSERT INTO "User" ("id", "phone") VALUES (?, ?)', "financial-user-2", "09120000002");
  await client.$executeRawUnsafe(
    'INSERT INTO "Wallet" ("id", "userId", "balance") VALUES (?, ?, ?)',
    "wallet-financial-1", "financial-user-1", 123450
  );
  await client.$executeRawUnsafe(
    'INSERT INTO "FinancialPayment" ("id", "userId", "amount", "purpose", "status", "gateway", "refundedAmount") VALUES (?, ?, ?, ?, ?, ?, ?)',
    "financial-payment-1", "financial-user-1", 50000, "WALLET_TOPUP", "PENDING", "ZARINPAL", 0
  );
  await client.$executeRawUnsafe(
    'INSERT INTO "WalletTransaction" ("id", "walletId", "userId", "type", "creditAmount", "debitAmount", "balanceBefore", "balanceAfter", "description") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    "wallet-tx-1", "wallet-financial-1", "financial-user-1", "DEPOSIT", 10000, 0, 0, 10000, "legacy transaction"
  );
  await client.$disconnect();
  client = new PrismaClient({ datasources: { db: { url: financialDatabaseUrl } } });
  await client.$connect();

  const financialMigration = await ensureFinancialSchema(client, financialDatabasePath);
  assert.equal(financialMigration.migrated, true);
  assert.ok(financialMigration.repairedColumns.includes("Wallet.currency"));
  assert.ok(financialMigration.repairedColumns.includes("FinancialPayment.idempotencyKey"));
  assert.ok(financialMigration.repairedColumns.includes("WalletTransaction.createdAt"));

  const repairedWallet = await client.$queryRawUnsafe(
    'SELECT "balance", "currency", "status", "createdAt", "updatedAt" FROM "Wallet" WHERE "id" = ?',
    "wallet-financial-1"
  );
  assert.equal(Number(repairedWallet[0].balance), 123450);
  assert.equal(repairedWallet[0].currency, "IRT");
  assert.equal(repairedWallet[0].status, "ACTIVE");
  assert.ok(repairedWallet[0].createdAt);
  assert.ok(repairedWallet[0].updatedAt);

  const repairedPayment = await client.$queryRawUnsafe(
    'SELECT "amount", "purpose", "status", "idempotencyKey" FROM "FinancialPayment" WHERE "id" = ?',
    "financial-payment-1"
  );
  assert.equal(Number(repairedPayment[0].amount), 50000);
  assert.equal(repairedPayment[0].purpose, "WALLET_TOPUP");
  assert.equal(repairedPayment[0].status, "PENDING");
  assert.equal(repairedPayment[0].idempotencyKey, "legacy-financial-payment:financial-payment-1");

  const repairedLedger = await client.$queryRawUnsafe(
    'SELECT "creditAmount", "debitAmount", "idempotencyKey" FROM "WalletTransaction" WHERE "id" = ?',
    "wallet-tx-1"
  );
  assert.equal(Number(repairedLedger[0].creditAmount), 10000);
  assert.equal(Number(repairedLedger[0].debitAmount), 0);
  assert.equal(repairedLedger[0].idempotencyKey, "legacy-wallet-transaction:wallet-tx-1");

  const seededWallets = await client.$queryRawUnsafe('SELECT COUNT(*) AS count FROM "Wallet"');
  assert.equal(Number(seededWallets[0].count), 2);
  assert.ok((await fs.stat(path.join(tempRoot, "backups", "financial.db.pre-financial-schema-v2.bak"))).size > 0);

  const secondFinancialRun = await ensureFinancialSchema(client, financialDatabasePath);
  assert.equal(secondFinancialRun.migrated, false);
  const walletCountAfterSecondRun = await client.$queryRawUnsafe('SELECT COUNT(*) AS count FROM "Wallet"');
  assert.equal(Number(walletCountAfterSecondRun[0].count), 2);
  assert.equal(await client.$queryRawUnsafe('SELECT COUNT(*) AS count FROM "WalletTransaction"').then(rows => Number(rows[0].count)), 1);

  console.log("Production SQLite bootstrap regression tests passed.");
} finally {
  if (client) await client.$disconnect().catch(() => {});
  await fs.rm(tempRoot, { recursive: true, force: true });
}
