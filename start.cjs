#!/usr/bin/env node
"use strict";

/**
 * VillaSento — zero-install boot wrapper.
 *
 * Use THIS file as the cPanel "Setup Node.js App" startup file
 * (Application startup file: start.cjs). It:
 *   1. Runs from the deployment root (no build steps needed there).
 *   2. Loads `.env` if present (without overriding variables already set in
 *      the cPanel UI or the shell — real environment always wins).
 *   3. If DATABASE_URL is still undefined, points Prisma at the bundled
 *      SQLite database `<this folder>/db/custom.db` using an ABSOLUTE path
 *      (relative `file:` URLs resolve against the Prisma client folder and
 *      break in standalone deployments).
 *   4. Starts the prebuilt Next.js standalone server (`server.js`).
 *
 * The host therefore needs nothing but a Node.js runtime: no npm install,
 * no prisma generate, no code edits.
 */

const path = require("path");
const fs = require("fs");

const ROOT = __dirname;

process.chdir(ROOT);
process.env.NODE_ENV = process.env.NODE_ENV || "production";

/** Minimal .env reader (KEY=VALUE, optional quotes). Returns {} on error. */
function readEnvFile(file) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const out = {};
    for (const line of raw.split(/\r?\n/)) {
      if (/^\s*(#|$)/.test(line)) continue;
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      let v = m[2].trim();
      if (
        (v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))
      ) {
        v = v.slice(1, -1);
      }
      out[m[1]] = v;
    }
    return out;
  } catch {
    return {};
  }
}

const fileEnv = readEnvFile(path.join(ROOT, ".env"));

// Apply .env values only for variables NOT already present in the real
// environment (cPanel UI values / shell exports keep priority).
for (const [key, value] of Object.entries(fileEnv)) {
  if (process.env[key] === undefined || process.env[key] === "") {
    process.env[key] = value;
  }
}

// Absolute SQLite fallback so a fresh deployment boots even with no .env.
if (!process.env.DATABASE_URL) {
  const dbPath = path.join(ROOT, "db", "custom.db");
  if (fs.existsSync(dbPath)) {
    process.env.DATABASE_URL = "file:" + dbPath;
    console.log(
      `[start.cjs] DATABASE_URL not set — using bundled database: ${dbPath}`
    );
  } else {
    console.warn(
      "[start.cjs] WARNING: no DATABASE_URL and no db/custom.db found in " +
        ROOT
    );
  }
}

try {
  require("./server.js");
} catch (error) {
  console.error("[start.cjs] Failed to start server.js:", error);
  process.exit(1);
}
