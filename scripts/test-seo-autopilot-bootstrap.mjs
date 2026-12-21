import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { ensureSeoAutopilotSchema } = require("../production-bootstrap.cjs");
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-seo-autopilot-"));
const databasePath = path.join(tempRoot, "seo.db");
const databaseUrl = "file:" + databasePath.replace(/\\/g, "/");
let client;

try {
  // Start with a pre-existing SQLite file and a legacy row to prove additive
  // bootstrap does not replace or rewrite existing application data.
  client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await client.$connect();
  await client.$executeRawUnsafe('CREATE TABLE "LegacyFixture" ("id" TEXT NOT NULL PRIMARY KEY, "value" TEXT NOT NULL)');
  await client.$executeRawUnsafe('INSERT INTO "LegacyFixture" ("id", "value") VALUES (?, ?)', "keep-1", "preserve-me");
  await client.$disconnect();
  client = null;

  client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await client.$connect();

  const first = await ensureSeoAutopilotSchema(client, databasePath);
  assert.equal(first.migrated, true);

  const run = await client.seoAuditRun.create({
    data: {
      idempotencyKey: "test:bootstrap",
      trigger: "MANUAL",
      status: "RUNNING",
      siteOrigin: "https://www.vilasento.ir",
      lockToken: "test-lock-token",
      activeKey: "SEO_AUTOPILOT_ACTIVE",
    },
  });
  const finding = await client.seoFinding.create({
    data: {
      fingerprint: "a".repeat(64),
      ruleId: "metadata.title.missing",
      severity: "HIGH",
      title: "عنوان SEO موجود نیست",
      description: "تست bootstrap",
      recommendation: "عنوان واقعی اضافه شود",
      url: "https://www.vilasento.ir/__bootstrap-test__",
      lastRunId: run.id,
    },
  });
  // Phase-2 tables (coverage inventory + fix ledger) must be additive too.
  const crawlUrl = await client.seoCrawlUrl.create({
    data: { url: "https://www.vilasento.ir/__bootstrap-test__", pathname: "/__bootstrap-test__", priorityHint: 25 },
  });
  const fix = await client.seoFix.create({
    data: {
      dedupeKey: "b".repeat(64),
      ruleId: "metadata.description.missing",
      url: "https://www.vilasento.ir/__bootstrap-test__",
      kind: "AUTO_SAFE",
      status: "PROPOSED",
    },
  });

  const repeated = await ensureSeoAutopilotSchema(client, databasePath);
  assert.equal(repeated.migrated, false);
  assert.equal(await client.seoAuditRun.count(), 1);
  assert.equal(await client.seoFinding.count(), 1);
  assert.equal(await client.seoCrawlUrl.count(), 1);
  assert.equal(await client.seoFix.count(), 1);

  const legacyRows = await client.$queryRawUnsafe('SELECT "value" FROM "LegacyFixture" WHERE "id" = ?', "keep-1");
  assert.equal(legacyRows[0].value, "preserve-me");

  const backupFiles = await fs.readdir(path.join(tempRoot, "backups"));
  assert.ok(backupFiles.length > 0, "schema bootstrap must create a safety backup");
  const backupStats = await fs.stat(path.join(tempRoot, "backups", backupFiles[0]));
  assert.ok(backupStats.size > 0, "safety backup must not be empty");

  await client.seoFix.delete({ where: { id: fix.id } });
  await client.seoCrawlUrl.delete({ where: { id: crawlUrl.id } });
  await client.seoFinding.delete({ where: { id: finding.id } });
  await client.seoAuditRun.delete({ where: { id: run.id } });

  console.log("SEO Autopilot SQLite bootstrap tests passed.");
} finally {
  if (client) await client.$disconnect().catch(() => {});
  await fs.rm(tempRoot, { recursive: true, force: true });
}
