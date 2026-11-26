/**
 * Generates `prisma/schema.generated.sql` — the canonical, pure-DDL SQL for
 * the current `prisma/schema.prisma` (created via `prisma migrate diff
 * --from-empty`). This file is consumed at runtime by
 * `scripts/runtime-db-sync.mjs` so hosts without the Prisma CLI can still
 * align their SQLite database with the deployed schema (additive-only).
 *
 * Runs as part of `npm run build` and `npm run build:bundle`.
 * No DATABASE_URL / database connection is required.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const schemaPath = path.join(projectRoot, "prisma", "schema.prisma");
const outputPath = path.join(projectRoot, "prisma", "schema.generated.sql");

if (!fs.existsSync(schemaPath)) {
  console.error(`[SCHEMA_SQL] schema.prisma not found: ${schemaPath}`);
  process.exit(1);
}

const cli = path.join(projectRoot, "node_modules", ".bin", process.platform === "win32" ? "prisma.cmd" : "prisma");
const command = fs.existsSync(cli) ? cli : "npx";

try {
  const sql = execFileSync(
    command,
    ["migrate", "diff", "--from-empty", "--to-schema-datamodel", schemaPath, "--script"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" }
  );

  if (!sql || sql.trim().length === 0) {
    console.error("[SCHEMA_SQL] prisma migrate diff returned empty output — aborting.");
    process.exit(1);
  }

  fs.writeFileSync(outputPath, sql, "utf8");
  const statements = sql.split(";").length - 1;
  console.log(`[SCHEMA_SQL] Generated ${outputPath} (~${statements} statements).`);
} catch (error) {
  console.error(`[SCHEMA_SQL] prisma migrate diff failed: ${error?.message || error}`);
  process.exit(1);
}
