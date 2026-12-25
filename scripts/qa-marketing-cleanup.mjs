#!/usr/bin/env node
/**
 * QA cleanup CLI — removes ONLY the rows created by the marketing QA dataset
 * (marker-scoped; see scripts/qa-marketing-dataset.mjs). Never touches any
 * other record.
 *
 * Usage:
 *   DATABASE_URL="file:<absolute path containing 'qa'>.db" node scripts/qa-marketing-cleanup.mjs
 */
import path from "node:path";

function guardDatabaseUrl() {
  const url = process.env.DATABASE_URL?.trim() ?? "";
  if (!url.startsWith("file:")) {
    console.error("✗ DATABASE_URL must be a SQLite file: URL (got something else).");
    process.exit(2);
  }
  const p = url.slice(5).toLowerCase();
  if (!p.includes("qa")) {
    console.error("✗ ایزوله‌سازی تضمین نشد: مسیر DATABASE_URL باید شامل «qa» باشد.");
    process.exit(2);
  }
  if (p.includes("custom") || p.includes("prod") || p.includes("production")) {
    console.error("✗ این مسیر شبیه دیتابیس واقعی است؛ cleanup فقط روی دیتابیس QA مجاز است.");
    process.exit(2);
  }
}

guardDatabaseUrl();

const { PrismaClient } = await import("@prisma/client");
const dataset = await import("./qa-marketing-dataset.mjs");

const dbPath = process.env.DATABASE_URL.slice(5);
const db = new PrismaClient({ datasourceUrl: "file:" + path.resolve(dbPath).split(path.sep).join("/") });

try {
  await db.$connect();
  await dataset.cleanupQaMarketingData(db, (m) => console.log(m));
  console.log("✓ QA marketing dataset removed (only marker-scoped rows).");
} finally {
  await db.$disconnect();
}
