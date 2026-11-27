import assert from "node:assert/strict";
import path from "node:path";
import { normalizeSqliteDatabaseUrl, sqliteDatabaseFilePath } from "../src/lib/sqliteDatabaseUrl.ts";

const schemaDirectory = path.resolve("fixtures", "villa", "prisma");
assert.equal(
  normalizeSqliteDatabaseUrl("file:../db/custom.db", { schemaDirectory }),
  "file:" + path.resolve("fixtures", "villa", "db", "custom.db").replace(/\\/g, "/"),
);
assert.equal(
  normalizeSqliteDatabaseUrl("file:./db/ci.db?connection_limit=1", { schemaDirectory }),
  "file:" + path.resolve("fixtures", "villa", "prisma", "db", "ci.db").replace(/\\/g, "/") + "?connection_limit=1",
);
assert.equal(normalizeSqliteDatabaseUrl("file:/srv/vilasento/db/custom.db", { schemaDirectory }), "file:/srv/vilasento/db/custom.db");
assert.equal(normalizeSqliteDatabaseUrl("postgresql://localhost/app", { schemaDirectory }), "postgresql://localhost/app");
assert.equal(sqliteDatabaseFilePath("file:/srv/vilasento/db/custom.db"), "/srv/vilasento/db/custom.db");
assert.equal(sqliteDatabaseFilePath("file::memory:"), null);

console.log("SQLite database URL resolution tests passed.");