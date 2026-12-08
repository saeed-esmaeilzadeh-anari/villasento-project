#!/usr/bin/env node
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
  "",
  'process.env.NODE_ENV = "production";',
  "process.chdir(__dirname);",
  "",
  "bootstrapProductionServer()",
  "  .then((result) => runGrowthBootstrap(result.databasePath))",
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