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
  "",
  'process.env.NODE_ENV = "production";',
  "process.chdir(__dirname);",
  "",
  "bootstrapProductionServer()",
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
  return true;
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

  // Never copy a developer's local SQLite database into a deployment target.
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

  // Runtime secrets and production data are intentionally excluded from the bundle.

  for (const forbidden of [".env", ".env.local", ".env.production", "db", "uploads", "tmp"]) {
    if (await exists(path.join(standaloneDir, forbidden))) {
      throw new Error("Persistent or secret path must not be included in Standalone: " + forbidden);
    }
  }

  const buildIdPath = path.join(standaloneDir, ".next", "BUILD_ID");
  const buildId = (await exists(buildIdPath))
    ? (await fs.readFile(buildIdPath, "utf8")).trim()
    : "BUILD_ID not found in deployment root";

  console.log("VillaSento standalone deployment prepared successfully.");
  console.log(`Deployment root: ${deployDir}`);
  console.log(`Standalone folder: ${standaloneDir}`);
  console.log("Runtime .env is not copied; keep the Production .env on the host.");
  console.log(`Build ID: ${buildId}`);
  console.log("Deployment-root .env, db/, uploads/ and tmp/ were preserved.");
}

main().catch((error) => {
  console.error("Standalone deployment preparation failed:");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
