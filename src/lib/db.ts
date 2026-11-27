import { existsSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { normalizeSqliteDatabaseUrl, sqliteDatabaseFilePath } from "./sqliteDatabaseUrl";
import { assertSupportPrismaCapabilities } from "./supportPrismaGuard";

const configuredDatabaseUrl = process.env.DATABASE_URL;
const normalizedDatabaseUrl = normalizeSqliteDatabaseUrl(configuredDatabaseUrl, {
  schemaDirectory: path.resolve(process.cwd(), "prisma"),
});

if (normalizedDatabaseUrl && normalizedDatabaseUrl !== configuredDatabaseUrl) {
  process.env.DATABASE_URL = normalizedDatabaseUrl;
  console.info("[DATABASE_URL] Relative SQLite URL resolved against prisma/schema.prisma.");
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development" && process.env.PRISMA_QUERY_LOG === "true"
        ? ["query", "warn", "error"]
        : ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export function assertSupportPrismaClient(): void {
  assertSupportPrismaCapabilities(db);
}

/** Validate the configured database file, verify connectivity and apply additive support DDL before requests. */
export async function ensureApplicationDatabaseReady(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("[DATABASE_BOOTSTRAP] DATABASE_URL is not configured.");
  }

  const sqliteFile = sqliteDatabaseFilePath(databaseUrl);
  if (sqliteFile && !existsSync(sqliteFile)) {
    throw new Error(
      "[DATABASE_BOOTSTRAP] SQLite file does not exist: " +
        sqliteFile +
        ". Refusing to let SQLite create a blank database at an incorrect path."
    );
  }

  await db.$queryRawUnsafe("SELECT 1");
  const { ensureSupportSchema } = await import("./supportSchemaBootstrap");
  await ensureSupportSchema(db);
}
