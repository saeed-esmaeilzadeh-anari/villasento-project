/**
 * VillaSento — Runtime database sync (additive-only, NO Prisma CLI).
 *
 * Purpose: make a prebuilt standalone deployment work on hosts where nothing
 * can be installed (`npm ci`, `prisma db push`, `prisma generate` are all
 * unavailable). At server startup (or manually via `node scripts/runtime-db-sync.mjs`)
 * this module aligns the SQLite database with the deployed schema:
 *
 *   1. Missing tables          → created from `prisma/schema.generated.sql`
 *   2. Missing columns         → added with `ALTER TABLE ... ADD COLUMN`
 *   3. Missing indexes         → created
 *
 * Safety rules (hard guarantees, never violated):
 *   - ADDITIVE ONLY: existing tables, columns and rows are never dropped,
 *     renamed or retyped. No DROP/DELETE/UPDATE statement is ever executed.
 *   - Every applied statement is created from `schema.generated.sql` which is
 *     produced at build time by `prisma migrate diff --from-empty` (pure DDL).
 *   - A file backup of the SQLite database is taken before the first change.
 *   - Columns that SQLite cannot add online (PRIMARY KEY / UNIQUE / NOT NULL
 *     without DEFAULT / non-constant DEFAULT) are reported, never forced.
 *   - Errors never crash the server: the result is logged and reported.
 *
 * Execution contexts:
 *   - `src/instrumentation.ts` imports and runs it once when the production
 *     server boots (cPanel Passenger, `node server.js`, `next start`, ...).
 *   - Standalone CLI: `node scripts/runtime-db-sync.mjs` (bundle ships it).
 *
 * Disable with: VILASENTO_DB_SYNC=off
 */
import fs from "node:fs";
import path from "node:path";

const LOG_PREFIX = "[VILASENTO_DB_SYNC]";

// ── Environment fallback (.env loader without dependencies) ──────────────
// Next.js standalone loads .env itself in most setups; this fallback makes
// the module self-sufficient (CLI mode / minimal hosts / Passenger).
// Exported for sibling runtime scripts (bootstrap-admin.mjs, ...).
export function loadEnvIntoProcess() {
  const candidates = [".env.local", ".env"];
  for (const name of candidates) {
    const file = path.join(process.cwd(), name);
    let raw;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined) continue; // existing env wins
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}

// ── DATABASE_URL helpers ──────────────────────────────────────────────
function sqliteFilePathFromUrl(databaseUrl) {
  if (typeof databaseUrl !== "string") return null;
  let rest = databaseUrl.trim();
  if (rest.startsWith("file://")) rest = rest.slice("file://".length);
  else if (rest.startsWith("file:")) rest = rest.slice("file:".length);
  if (!rest || rest.includes("://")) return null;

  // Prisma SQLite URLs may include query parameters. They are URL options,
  // not part of the filesystem path.
  rest = rest.split(/[?#]/, 1)[0];
  if (rest.startsWith("localhost/")) rest = rest.slice("localhost".length);
  try { rest = decodeURIComponent(rest); } catch { /* keep the literal path */ }
  return path.resolve(path.isAbsolute(rest) ? rest : path.join(process.cwd(), rest));
}

// ── Schema SQL loading ──────────────────────────────────────────────
function findSchemaSqlFile() {
  const candidates = [
    path.join(process.cwd(), "prisma", "schema.generated.sql"),
    path.join(process.cwd(), "prisma", "schema.sql"),
  ];
  for (const file of candidates) {
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // keep looking
    }
  }
  return null;
}

/** Split Prisma-generated DDL into individual statements (quote-aware). */
function splitSqlStatements(sql) {
  const lines = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--")); // -- CreateTable / -- CreateIndex
  const cleaned = lines.join("\n");
  const statements = [];
  let current = "";
  let inString = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const char = cleaned[i];
    if (char === "'" ) {
      if (inString && cleaned[i + 1] === "'") { current += "''"; i += 1; continue; }
      inString = !inString;
    }
    if (char === ";" && !inString) {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      continue;
    }
    current += char;
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

const TABLE_RE = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/i;
const INDEX_RE = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/i;

function classifyStatement(statement) {
  const table = statement.match(TABLE_RE);
  if (table) return { kind: "table", name: table[1] || table[2] };
  const index = statement.match(INDEX_RE);
  if (index) return { kind: "index", name: index[1] || index[2] };
  return { kind: "other", name: null };
}

/** Extract the column definitions of a `CREATE TABLE` statement. */
function parseCreateTableColumns(statement) {
  const open = statement.indexOf("(");
  if (open === -1) return [];
  let depth = 0;
  let end = -1;
  let inString = false;
  for (let i = open; i < statement.length; i += 1) {
    const char = statement[i];
    if (char === "'") inString = !inString;
    if (inString) continue;
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  if (end === -1) return [];
  const body = statement.slice(open + 1, end);

  const parts = [];
  let part = "";
  depth = 0;
  inString = false;
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (char === "'") inString = !inString;
    if (!inString) {
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      else if (char === "," && depth === 0) {
        parts.push(part.trim());
        part = "";
        continue;
      }
    }
    part += char;
  }
  if (part.trim()) parts.push(part.trim());

  const TABLE_CONSTRAINT_RE = /^(CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK)\b/i;
  const columns = [];
  for (const rawPart of parts) {
    const part = rawPart.replace(/\s+/g, " ").trim();
    if (!part || TABLE_CONSTRAINT_RE.test(part)) continue;
    const nameMatch = part.match(/^"([^"]+)"|^([A-Za-z_][A-Za-z0-9_]*)/);
    if (!nameMatch) continue;
    columns.push({
      name: nameMatch[1] || nameMatch[2],
      definition: part,
      addable: isAddableColumnDefinition(part),
    });
  }
  return columns;
}

/**
 * SQLite `ALTER TABLE ... ADD COLUMN` restrictions:
 * - cannot add PRIMARY KEY / UNIQUE columns
 * - NOT NULL requires a (constant) DEFAULT
 * - DEFAULT CURRENT_TIMESTAMP (non-constant) is not allowed
 */
function isAddableColumnDefinition(definition) {
  if (/PRIMARY\s+KEY/i.test(definition)) return false;
  if (/^UNIQUE\b/i.test(definition)) return false;
  if (/DEFAULT\s+CURRENT_TIMESTAMP/i.test(definition)) return false;
  if (/NOT\s+NULL/i.test(definition) && !/DEFAULT\s/i.test(definition)) return false;
  return true;
}

// ── Backup ──────────────────────────────────────────────────────
async function backupDatabaseFile(databaseUrl, prisma, log) {
  const dbFile = sqliteFilePathFromUrl(databaseUrl);
  if (!dbFile) return { ok: false, reason: "DATABASE_URL is not a supported SQLite file URL." };

  let stat;
  try {
    stat = fs.statSync(dbFile);
  } catch {
    return { ok: false, reason: `SQLite database file was not found: ${dbFile}` };
  }
  if (!stat.isFile() || stat.size === 0) {
    return { ok: false, reason: `SQLite database file is not a valid non-empty file: ${dbFile}` };
  }

  const dir = path.dirname(dbFile);
  const base = path.basename(dbFile);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = path.join(dir, `backup-before-runtime-sync-${stamp}`);
  const backupFile = path.join(backupDir, base);

  try {
    fs.mkdirSync(backupDir, { recursive: true });

    // VACUUM INTO creates a consistent, standalone SQLite snapshot and
    // includes committed WAL contents. Copying only the main .db file while
    // SQLite is in WAL mode can produce an incomplete backup.
    const escapedBackupPath = backupFile.replace(/'/g, "''");
    await prisma.$executeRawUnsafe(`VACUUM INTO '${escapedBackupPath}'`);

    const backupStat = fs.statSync(backupFile);
    if (!backupStat.isFile() || backupStat.size === 0) {
      throw new Error("SQLite backup was created but is empty.");
    }

    log.info(`${LOG_PREFIX} Consistent SQLite backup created: ${backupFile}`);
    return { ok: true, path: backupDir };
  } catch (error) {
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* best effort */ }
    const reason = error?.message || String(error);
    log.error(`${LOG_PREFIX} Backup FAILED — no schema changes will be applied: ${reason}`);
    return { ok: false, reason };
  }
}

// ── Main entry ──────────────────────────────────────────────
/**
 * @param {{ trigger?: string, log?: Pick<Console, "info"|"warn"|"error"> }} [options]
 * @returns {Promise<{status: string, applied?: string[], problems?: string[],
 *   backupPath?: string|null, reason?: string, schemaFile?: string|null}>}
 */
export async function runRuntimeDbSync(options = {}) {
  const trigger = options.trigger || "manual";
  const log = options.log || console;

  if (process.env.VILASENTO_DB_SYNC === "off" || process.env.VILASENTO_DB_SYNC === "0") {
    log.info(`${LOG_PREFIX} Disabled via VILASENTO_DB_SYNC=off (trigger: ${trigger}).`);
    return { status: "skipped", reason: "disabled-by-env" };
  }

  loadEnvIntoProcess();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    log.error(`${LOG_PREFIX} DATABASE_URL is not set — cannot sync (trigger: ${trigger}).`);
    return { status: "error", reason: "missing-database-url" };
  }

  // Do not let Prisma silently create an empty SQLite file when DATABASE_URL
  // points to a typo or an unmounted directory. Production must fail closed.
  const configuredDbFile = sqliteFilePathFromUrl(databaseUrl);
  if (!configuredDbFile) {
    log.error(`${LOG_PREFIX} DATABASE_URL is not a supported SQLite file URL.`);
    return { status: "error", reason: "unsupported-database-url" };
  }
  try {
    const databaseStat = fs.statSync(configuredDbFile);
    if (!databaseStat.isFile() || databaseStat.size === 0) {
      log.error(`${LOG_PREFIX} SQLite database file is empty or not a file: ${configuredDbFile}`);
      return { status: "error", reason: "invalid-database-file" };
    }
  } catch {
    log.error(`${LOG_PREFIX} SQLite database file does not exist: ${configuredDbFile}`);
    return { status: "error", reason: "database-file-not-found" };
  }

  const schemaFile = findSchemaSqlFile();
  if (!schemaFile) {
    log.warn(
      `${LOG_PREFIX} prisma/schema.generated.sql not found — skipping. ` +
      `It is generated by the build (npm run build:bundle or npm run build).`
    );
    return { status: "skipped", reason: "missing-schema-sql" };
  }

  let statements;
  try {
    statements = splitSqlStatements(fs.readFileSync(schemaFile, "utf8"));
  } catch (error) {
    log.error(`${LOG_PREFIX} Failed to read ${schemaFile}: ${error?.message || error}`);
    return { status: "error", reason: "unreadable-schema-sql" };
  }
  if (statements.length === 0) {
    return { status: "skipped", reason: "empty-schema-sql", schemaFile };
  }

  let PrismaClient;
  try {
    ({ PrismaClient } = await import("@prisma/client"));
  } catch (error) {
    log.error(`${LOG_PREFIX} @prisma/client is not available: ${error?.message || error}`);
    return { status: "error", reason: "missing-prisma-client" };
  }

  const prisma = new PrismaClient({ log: [] });
  try {
    const rows = await prisma.$queryRawUnsafe(
      "SELECT name, type FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%'"
    );
    const existingTables = new Set(rows.filter((r) => r.type === "table").map((r) => r.name));
    const existingIndexes = new Set(rows.filter((r) => r.type === "index").map((r) => r.name));
    const freshDatabase = existingTables.size === 0;

    const plan = [];
    const problems = [];

    for (const statement of statements) {
      const info = classifyStatement(statement);
      if (info.kind === "table") {
        if (freshDatabase || !existingTables.has(info.name)) {
          plan.push({ statement, label: `CREATE TABLE ${info.name}` });
        } else {
          // Table exists: add missing columns only (data is never touched).
          const columns = parseCreateTableColumns(statement);
          let present;
          try {
            const tableInfo = await prisma.$queryRawUnsafe(
              `SELECT name FROM pragma_table_info('${info.name.replace(/'/g, "''")}')`
            );
            present = new Set(tableInfo.map((r) => r.name));
          } catch (error) {
            problems.push(`table ${info.name}: failed to read columns (${error?.message || error})`);
            continue;
          }
          for (const column of columns) {
            if (present.has(column.name)) continue;
            if (!column.addable) {
              problems.push(
                `column ${info.name}.${column.name} needs manual migration ` +
                `(SQLite cannot ADD COLUMN with PK/UNIQUE/NOT-NULL-without-DEFAULT/CURRENT_TIMESTAMP)`
              );
              continue;
            }
            plan.push({
              statement: `ALTER TABLE "${info.name}" ADD COLUMN ${column.definition}`,
              label: `ALTER TABLE ${info.name} ADD COLUMN ${column.name}`,
            });
          }
        }
      } else if (info.kind === "index") {
        if (!existingIndexes.has(info.name) && (freshDatabase || existingTables.size > 0)) {
          plan.push({ statement, label: `CREATE INDEX ${info.name}` });
        }
      } else if (freshDatabase) {
        // Non-DDL statements are only expected on a fully fresh database.
        plan.push({ statement, label: statement.slice(0, 60) });
      }
    }

    if (plan.length === 0) {
      const status = problems.length > 0 ? "error" : "up-to-date";
      if (problems.length > 0) log.error(`${LOG_PREFIX} Manual attention required: ${problems.join(" | ")}`);
      else log.info(`${LOG_PREFIX} Schema is up to date (trigger: ${trigger}).`);
      return { status, applied: [], problems, schemaFile };
    }

    const backup = await backupDatabaseFile(databaseUrl, prisma, log);
    if (!backup.ok) {
      return {
        status: "error",
        applied: [],
        problems: [...problems, `database backup failed: ${backup.reason}`],
        backupPath: null,
        reason: "database-backup-failed",
        schemaFile,
      };
    }
    const backupPath = backup.path;
    log.info(`${LOG_PREFIX} Applying ${plan.length} additive schema change(s) (trigger: ${trigger})...`);

    const applied = [];
    for (const item of plan) {
      try {
        await prisma.$executeRawUnsafe(item.statement);
        applied.push(item.label);
        log.info(`${LOG_PREFIX}   ✓ ${item.label}`);
      } catch (error) {
        const message = error?.message || String(error);
        // Idempotency: a concurrent/previous run may have applied a change.
        if (/already exists|duplicate column name/i.test(message)) {
          log.warn(`${LOG_PREFIX}   ↷ skipped (already exists): ${item.label}`);
          continue;
        }
        log.error(`${LOG_PREFIX}   ✗ FAILED: ${item.label} — ${message}`);
        log.error(`${LOG_PREFIX} Remaining statements were NOT applied. Fix the issue and restart.`);
        return { status: "error", applied, problems, backupPath, reason: message, schemaFile };
      }
    }

    if (problems.length > 0) {
      log.error(`${LOG_PREFIX} Schema sync partially completed. Manual attention is required: ${problems.join(" | ")}`);
      return { status: "partial", applied, problems, backupPath, schemaFile };
    }
    log.info(`${LOG_PREFIX} Schema sync complete: ${applied.length} change(s) applied.`);
    return { status: "synced", applied, problems, backupPath, schemaFile };
  } catch (error) {
    log.error(`${LOG_PREFIX} Unexpected failure (trigger: ${trigger}): ${error?.message || error}`);
    return { status: "error", reason: error?.message || String(error), schemaFile };
  } finally {
    try {
      await prisma.$disconnect();
    } catch {
      // ignore disconnect issues
    }
  }
}

// Allow running directly: `node scripts/runtime-db-sync.mjs`
const invokedDirectly =
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.basename(process.argv[1]) === "runtime-db-sync.mjs";

if (invokedDirectly) {
  runRuntimeDbSync({ trigger: "cli" })
    .then((result) => {
      if (result.status === "error") process.exitCode = 1;
    })
    .catch((error) => {
      console.error(`${LOG_PREFIX} Fatal:`, error);
      process.exitCode = 1;
    });
}
