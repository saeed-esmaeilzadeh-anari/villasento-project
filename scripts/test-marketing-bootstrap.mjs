import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { bootstrapMarketingSchema, MARKETING_TABLE_NAMES } = require("./marketing-bootstrap.cjs");
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-marketing-bootstrap-"));
const databasePath = path.join(tempRoot, "marketing.db");
const databaseUrl = "file:" + databasePath.replace(/\\/g, "/");
let client;

try {
  // Model an already-running VilaSento database that has the base User table,
  // but predates the Smart Lead CRM tables.
  client = new PrismaClient({ datasourceUrl: databaseUrl });
  await client.$connect();
  await client.$executeRawUnsafe(
    'CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY, "phone" TEXT NOT NULL)'
  );
  await client.$executeRawUnsafe(
    'INSERT INTO "User" ("id", "phone") VALUES (?, ?)', "existing-user-1", "09120000000"
  );
  await client.$disconnect();
  client = null;

  const first = await bootstrapMarketingSchema(databasePath);
  assert.equal(first.migrated, true);
  assert.equal(first.skipped, false);

  client = new PrismaClient({ datasourceUrl: databaseUrl });
  await client.$connect();

  const tableRows = await client.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table'"
  );
  const actualTables = new Set(tableRows.map((row) => row.name));
  for (const tableName of MARKETING_TABLE_NAMES) {
    assert.ok(actualTables.has(tableName), "missing table " + tableName);
  }

  const indexRows = await client.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='index'"
  );
  const actualIndexes = new Set(indexRows.map((row) => row.name));
  for (const indexName of [
    "MarketingLead_phoneE164_key",
    "MarketingCampaign_status_scheduledAt_idx",
    "CampaignRecipient_campaignId_leadId_key",
    "OutboundMessage_dedupeKey_key",
    "MessageSuppression_phoneE164_key",
    "LeadOpportunity_sourcePlatform_externalUrl_key",
  ]) {
    assert.ok(actualIndexes.has(indexName), "missing index " + indexName);
  }

  // Exercise every CRM delegate against the bootstrapped schema.
  const template = await client.marketingTemplate.create({
    data: {
      id: "template-1",
      key: "owner-acquisition",
      name: "Owner acquisition",
      body: "Register your property",
    },
  });
  const lead = await client.marketingLead.create({
    data: { id: "lead-1", phoneE164: "+989121234567" },
  });
  const campaign = await client.marketingCampaign.create({
    data: { id: "campaign-1", name: "test", templateId: template.id },
  });
  await client.marketingConsent.create({
    data: { id: "consent-1", leadId: lead.id, granted: true, source: "OPTIN_FORM" },
  });
  await client.leadHistoryEvent.create({
    data: { id: "history-1", leadId: lead.id, type: "CREATED" },
  });
  const recipient = await client.campaignRecipient.create({
    data: {
      id: "recipient-1",
      campaignId: campaign.id,
      leadId: lead.id,
      dedupeKey: "campaign-1:lead-1",
    },
  });
  await client.outboundMessage.create({
    data: {
      id: "message-1",
      campaignId: campaign.id,
      recipientId: recipient.id,
      leadId: lead.id,
      channel: "SMS",
      provider: "UNCONFIGURED",
      toMask: "0912*****567",
      bodySnapshot: "test",
      dedupeKey: "campaign-1:lead-1:SMS",
    },
  });
  await client.messageSuppression.create({
    data: { id: "suppression-1", phoneE164: "+989121234567", source: "TEST" },
  });
  await client.leadOpportunity.create({
    data: { id: "opportunity-1", externalUrl: "https://divar.ir/v/test-listing" },
  });

  assert.equal(await client.marketingLead.count(), 1);
  assert.equal(await client.marketingConsent.count(), 1);
  assert.equal(await client.leadHistoryEvent.count(), 1);
  assert.equal(await client.marketingTemplate.count(), 1);
  assert.equal(await client.marketingCampaign.count(), 1);
  assert.equal(await client.campaignRecipient.count(), 1);
  assert.equal(await client.outboundMessage.count(), 1);
  assert.equal(await client.messageSuppression.count(), 1);
  assert.equal(await client.leadOpportunity.count(), 1);

  const existingUser = await client.$queryRawUnsafe(
    'SELECT "phone" FROM "User" WHERE "id" = ?', "existing-user-1"
  );
  assert.equal(existingUser[0].phone, "09120000000");

  await client.$disconnect();
  client = null;

  // Idempotent second run: existing CRM rows are preserved and no backup
  // or table recreation is required.
  const second = await bootstrapMarketingSchema(databasePath);
  assert.equal(second.migrated, false);

  client = new PrismaClient({ datasourceUrl: databaseUrl });
  await client.$connect();
  assert.equal(await client.marketingLead.count(), 1);
  assert.equal(await client.outboundMessage.count(), 1);
  assert.equal(await client.leadOpportunity.count(), 1);

  const backupDir = path.join(tempRoot, "backups");
  const backups = await fs.readdir(backupDir);
  assert.ok(backups.some((name) => name.includes(".pre-marketing-crm-v1-")));
  const backupStat = await fs.stat(path.join(backupDir, backups[0]));
  assert.ok(backupStat.size > 0);

  console.log("Marketing SQLite bootstrap regression tests passed.");
} finally {
  if (client) await client.$disconnect().catch(() => {});
  await fs.rm(tempRoot, { recursive: true, force: true });
}
