import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tempDir = await mkdtemp(path.join(os.tmpdir(), "vila-support-schema-"));
const databaseFile = path.join(tempDir, "support-test.db");
process.env.DATABASE_URL = "file:" + databaseFile.replace(/\\/g, "/");

const [{ PrismaClient }, { ensureSupportSchema }] = await Promise.all([
  import("@prisma/client"),
  import("../src/lib/supportSchemaBootstrap.ts"),
]);
const db = new PrismaClient();

try {
  await db.$executeRawUnsafe('CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY)');
  await db.$executeRawUnsafe(
    'CREATE TABLE "Faq" (' +
      '"id" TEXT NOT NULL PRIMARY KEY, ' +
      '"question" TEXT NOT NULL, ' +
      '"answer" TEXT NOT NULL, ' +
      '"sort" INTEGER NOT NULL DEFAULT 0, ' +
      '"isActive" BOOLEAN NOT NULL DEFAULT true)'
  );

  await ensureSupportSchema(db);
  await ensureSupportSchema(db);

  const faqColumns = await db.$queryRawUnsafe('PRAGMA table_info("Faq")');
  assert.ok(faqColumns.some((column) => column.name === "category"));

  await db.$executeRawUnsafe('INSERT INTO "User" ("id") VALUES (\'support-agent-user\')');
  await db.supportAgent.create({
    data: { userId: "support-agent-user", availabilityStatus: "AVAILABLE" },
  });

  const conversation = await db.supportConversation.create({
    data: { guestToken: "guest-token-test", guestName: "Test Guest", subject: "Schema test" },
  });
  await db.supportMessage.create({
    data: { conversationId: conversation.id, content: "Support schema is ready" },
  });
  await db.faq.create({
    data: { question: "test", answer: "test", category: "GENERAL" },
  });

  assert.equal(await db.supportAgent.count(), 1);
  assert.equal(await db.supportConversation.count(), 1);
  assert.equal(await db.supportMessage.count(), 1);
  assert.equal(await db.faq.count(), 1);

  console.log("Additive support schema bootstrap tests passed.");
} finally {
  await db.$disconnect();
  await rm(tempDir, { recursive: true, force: true });
}
