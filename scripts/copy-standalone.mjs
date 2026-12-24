/**
 * Build a self-contained VillaSento deployment package for cPanel.
 * The contents of .next/standalone are intended to be copied into the cPanel
 * Node application's root. Production .env, database and uploads are excluded.
 */
import fs from "node:fs/promises";
import path from "node:path";

const projectRoot = process.cwd();
const standaloneDir = path.join(projectRoot, ".next", "standalone");
const staticDir = path.join(projectRoot, ".next", "static");
const publicDir = path.join(projectRoot, "public");
const prismaClientDir = path.join(projectRoot, "node_modules", "@prisma", "client");
const generatedPrismaDir = path.join(projectRoot, "node_modules", ".prisma", "client");
const bootstrapSource = path.join(projectRoot, "scripts", "production-bootstrap.cjs");
const growthBootstrapSource = path.join(projectRoot, "growth-bootstrap.cjs");
const marketingBootstrapSource = path.join(projectRoot, "scripts", "marketing-bootstrap.cjs");

const deployDir = process.env.STANDALONE_DEPLOY_DIR
  ? path.resolve(projectRoot, process.env.STANDALONE_DEPLOY_DIR)
  : projectRoot;

const preservedNames = new Set([".env", "db", "uploads", "tmp"]);

const SERVER_WRAPPER = [
  "#!/usr/bin/env node",
  '"use strict";',
  "",
  'const path = require("node:path");',
  'const { bootstrapProductionServer } = require("./production-bootstrap.cjs");',
  'const { runGrowthBootstrap } = require("./growth-bootstrap.cjs");',
  'const { bootstrapMarketingSchema } = require("./marketing-bootstrap.cjs");',
  "",
  'process.env.NODE_ENV = "production";',
  "process.chdir(__dirname);",
  "",
  "bootstrapProductionServer()",
  "  .then(async (result) => {",
  "    await runGrowthBootstrap(result.databasePath);",
  "    await bootstrapMarketingSchema(result.databasePath).catch((error) => {",
  "      // Marketing is an optional admin module: never take the public site down",
  "      // when CRM schema migration is blocked. The failure remains explicit in logs.",
  "      console.error(",
  '        "[MARKETING_BOOTSTRAP] CRM unavailable; main site will continue:",',
  "        error && error.stack ? error.stack : error",
  "      );",
  "    });",
  "    return result;",
  "  })",
  "  .then(() => {",
  '    require(path.join(__dirname, "server-next.js"));',
  "  })",
  "  .catch((error) => {",
  '    console.error("[VILASENTO_STARTUP_ABORTED] Application was not started.");',
  '    console.error(error && error.stack ? error.stack : error);',
  "    process.exitCode = 1;",
  "  });",
  "",
].join("\n");

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function copyDirectory(source, destination) {
  if (!(await exists(source))) {
    throw new Error("Required deployment directory is missing: " + source);
  }
  await fs.mkdir(destination, { recursive: true });
  await fs.cp(source, destination, {
    recursive: true,
    force: true,
    preserveTimestamps: true,
    dereference: true,
  });
}

async function main() {
  const generatedServer = path.join(standaloneDir, "server.js");
  if (!(await exists(generatedServer))) {
    throw new Error("standalone/server.js was not found. Run next build first.");
  }
  if (!(await exists(staticDir))) {
    throw new Error("Next static assets are missing. Build output is incomplete.");
  }

  await copyDirectory(staticDir, path.join(standaloneDir, ".next", "static"));
  // Next ships the webpack build cache (.next/cache) inside standalone output;
  // it is build-time only (~350 MB) and is never read at runtime. Strip it so
  // the upload package stays lean. Next recreates its runtime cache folders
  // (ISR/fetch) on demand on the host.
  await fs.rm(path.join(standaloneDir, ".next", "cache"), { recursive: true, force: true });
  if (await exists(publicDir)) {
    await fs.rm(path.join(standaloneDir, "public"), { recursive: true, force: true });
    await copyDirectory(publicDir, path.join(standaloneDir, "public"));
  }

  // Explicitly copy the generated Prisma runtime and downloaded native engines.
  await copyDirectory(
    prismaClientDir,
    path.join(standaloneDir, "node_modules", "@prisma", "client")
  );
  await copyDirectory(
    generatedPrismaDir,
    path.join(standaloneDir, "node_modules", ".prisma", "client")
  );

  // Never put local credentials, database files or persistent uploads in a release.
  for (const entry of await fs.readdir(standaloneDir, { withFileTypes: true })) {
    if (
      preservedNames.has(entry.name) ||
      entry.name.startsWith(".env")
    ) {
      await fs.rm(path.join(standaloneDir, entry.name), { recursive: true, force: true });
    }
  }

  // Preserve Next's generated server under a distinct name; server.js becomes
  // the preflight entry point that migrates SQLite before Next accepts traffic.
  await fs.copyFile(generatedServer, path.join(standaloneDir, "server-next.js"));
  await fs.copyFile(bootstrapSource, path.join(standaloneDir, "production-bootstrap.cjs"));
  await fs.copyFile(growthBootstrapSource, path.join(standaloneDir, "growth-bootstrap.cjs"));
  await fs.copyFile(marketingBootstrapSource, path.join(standaloneDir, "marketing-bootstrap.cjs"));
  await fs.writeFile(generatedServer, SERVER_WRAPPER, "utf8");

  await fs.mkdir(deployDir, { recursive: true });
  const entries = await fs.readdir(standaloneDir, { withFileTypes: true });

  for (const entry of entries) {
    if (preservedNames.has(entry.name) || entry.name.startsWith(".env")) continue;

    // The project root already has the full Next build in .next. Copying its
    // nested .next/standalone/.next back into its parent would recurse.
    if (entry.name === ".next" && path.resolve(deployDir) === path.resolve(projectRoot)) {
      continue;
    }

    const source = path.join(standaloneDir, entry.name);
    const destination = path.join(deployDir, entry.name);
    await fs.cp(source, destination, {
      recursive: true,
      force: true,
      preserveTimestamps: true,
      dereference: true,
    });
  }

  const required = [
    "server.js",
    "server-next.js",
    "production-bootstrap.cjs",
    "growth-bootstrap.cjs",
    "marketing-bootstrap.cjs",
    "node_modules/@prisma/client",
    "node_modules/.prisma/client",
    ".next/static",
  ];
  const missing = [];
  for (const relative of required) {
    if (!(await exists(path.join(standaloneDir, relative)))) missing.push(relative);
  }
  if (missing.length) {
    throw new Error("Standalone package is incomplete; missing: " + missing.join(", "));
  }

  for (const forbidden of [".env", ".env.local", ".env.production", "db", "uploads", "tmp"]) {
    if (await exists(path.join(standaloneDir, forbidden))) {
      throw new Error("Persistent or secret path must not be included in Standalone: " + forbidden);
    }
  }

  const buildIdPath = path.join(standaloneDir, ".next", "BUILD_ID");
  const buildId = (await exists(buildIdPath))
    ? (await fs.readFile(buildIdPath, "utf8")).trim()
    : "BUILD_ID not found";

  console.log("VillaSento standalone package prepared successfully.");
  console.log("Upload folder: " + standaloneDir);
  console.log("Local deploy root: " + deployDir);
  console.log("Build ID: " + buildId);
  console.log("Included: Prisma Client 6.19.3, Linux engines, automatic Support/Growth/Marketing SQLite startup schema checks.");
  console.log("Excluded: .env, db/, uploads/, tmp/ and .next/cache (build-time only).");
}

main().catch((error) => {
  console.error("Standalone deployment preparation failed:");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
