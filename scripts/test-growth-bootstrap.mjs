import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * AI Growth Engine SQLite bootstrap regression tests.
 *
 * Proves the additive growth phase:
 *  1. creates the nine Growth* tables only when missing,
 *  2. adds PropertyImage.alt as an ADD-ONLY column on an existing table,
 *  3. preserves legacy rows byte-for-byte,
 *  4. creates a non-empty safety backup,
 *  5. is idempotent (second run reports migrated=false and changes nothing).
 */
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-growth-engine-"));
const databasePath = path.join(tempRoot, "growth.db");
const databaseUrl = "file:" + databasePath.replace(/\\/g, "/");
const { ensureGrowthEngineSchema } = await import("../scripts/production-bootstrap.cjs");
let client;

try {
  // Pre-existing database with a legacy PropertyImage table (NO alt column)
  // and a legacy row that must survive the bootstrap untouched.
  client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await client.$connect();
  await client.$executeRawUnsafe(
    'CREATE TABLE "PropertyImage" ("id" TEXT NOT NULL PRIMARY KEY, "propertyId" TEXT NOT NULL, "url" TEXT NOT NULL, "sort" INTEGER NOT NULL DEFAULT 0)'
  );
  await client.$executeRawUnsafe(
    'INSERT INTO "PropertyImage" ("id", "propertyId", "url", "sort") VALUES (?, ?, ?, ?)',
    "legacy-img-1", "legacy-prop-1", "https://www.vilasento.ir/uploads/legacy.jpg", 0
  );
  await client.$executeRawUnsafe('CREATE TABLE "LegacyFixture" ("id" TEXT NOT NULL PRIMARY KEY, "value" TEXT NOT NULL)');
  await client.$executeRawUnsafe('INSERT INTO "LegacyFixture" ("id", "value") VALUES (?, ?)', "keep-1", "preserve-me");
  await client.$disconnect();
  client = null;

  client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await client.$connect();

  const first = await ensureGrowthEngineSchema(client, databasePath);
  assert.equal(first.migrated, true);

  // All nine growth tables exist.
  const tableNames = (await client.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table'"
  )).map((r) => r.name);
  for (const table of [
    "GrowthGoogleConnection", "GrowthSyncRun", "GrowthSearchDaily",
    "GrowthKeywordOpportunity", "GrowthAiSuggestion", "GrowthContentDraft",
    "GrowthShareLink", "GrowthCampaignDaily", "GrowthEventDaily",
  ]) {
    assert.ok(tableNames.includes(table), `missing growth table: ${table}`);
  }

  // PropertyImage.alt was added ADD-ONLY and legacy rows survive.
  const columns = (await client.$queryRawUnsafe('PRAGMA table_info("PropertyImage")')).map((c) => c.name);
  assert.ok(columns.includes("alt"), "PropertyImage.alt column must be added");
  const legacyImage = (await client.$queryRawUnsafe('SELECT "id", "url", "alt" FROM "PropertyImage" WHERE "id" = ?', "legacy-img-1"))[0];
  assert.equal(legacyImage.url, "https://www.vilasento.ir/uploads/legacy.jpg");
  assert.equal(legacyImage.alt, "", "existing rows keep the empty alt default");

  // A connection + a real GSC row + an opportunity persist correctly.
  const conn = await client.growthGoogleConnection.create({
    data: { provider: "GOOGLE", status: "CONNECTED", clientId: "test-id", grantedScopes: "a b" },
  });
  const syncRun = await client.growthSyncRun.create({
    data: { kind: "GSC_SYNC", trigger: "SCHEDULED", status: "RUNNING", idempotencyKey: "gsc-sync:2026-01-20" },
  });
  const searchRow = await client.growthSearchDaily.create({
    data: { day: "2026-01-18", dimension: "SITE", key: "", impressions: 120, clicks: 8, ctr: 0.0667, position: 14.2 },
  });
  const dupAttempt = client.growthSearchDaily.create({
    data: { day: "2026-01-18", dimension: "SITE", key: "", impressions: 999 },
  });
  await assert.rejects(dupAttempt, "the (day, dimension, key) unique constraint must hold");
  const opp = await client.growthKeywordOpportunity.create({
    data: { dedupeKey: "gsc:test1", query: "خرید ویلا رضویه", source: "GSC", priority: 80, impressions: 500, clicks: 9 },
  });

  // Second run: idempotent, nothing re-created, no extra backup.
  const backupsBefore = (await fs.readdir(path.join(tempRoot, "backups"))).length;
  const repeated = await ensureGrowthEngineSchema(client, databasePath);
  assert.equal(repeated.migrated, false);
  assert.equal(await client.growthGoogleConnection.count(), 1);
  assert.equal(await client.growthSyncRun.count(), 1);
  assert.equal(await client.growthSearchDaily.count(), 1);
  assert.equal(await client.growthKeywordOpportunity.count(), 1);
  const backupsAfter = (await fs.readdir(path.join(tempRoot, "backups"))).length;
  assert.equal(backupsAfter, backupsBefore, "no backup is created when the schema is already complete");

  // The unique idempotencyKey acts as the cross-process lease.
  await assert.rejects(
    client.growthSyncRun.create({
      data: { kind: "GSC_SYNC", trigger: "SCHEDULED", status: "RUNNING", idempotencyKey: "gsc-sync:2026-01-20" },
    }),
    "duplicate scheduled claim on the same Tehran day must fail"
  );

  const legacyRows = await client.$queryRawUnsafe('SELECT "value" FROM "LegacyFixture" WHERE "id" = ?', "keep-1");
  assert.equal(legacyRows[0].value, "preserve-me");

  const backupFiles = await fs.readdir(path.join(tempRoot, "backups"));
  assert.ok(backupFiles.length > 0, "bootstrap must create a safety backup");
  const backupStats = await fs.stat(path.join(tempRoot, "backups", backupFiles[0]));
  assert.ok(backupStats.size > 0, "safety backup must not be empty");

  await client.growthKeywordOpportunity.delete({ where: { id: opp.id } });
  await client.growthSearchDaily.delete({ where: { id: searchRow.id } });
  await client.growthSyncRun.delete({ where: { id: syncRun.id } });
  await client.growthGoogleConnection.delete({ where: { id: conn.id } });

  console.log("AI Growth Engine SQLite bootstrap tests passed.");
} finally {
  if (client) await client.$disconnect().catch(() => {});
  await fs.rm(tempRoot, { recursive: true, force: true });
}
