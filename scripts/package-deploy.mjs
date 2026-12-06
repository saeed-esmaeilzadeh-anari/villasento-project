/**
 * Assemble the VillaSento zero-install deployment package.
 *
 * Run AFTER `npm run build` (which already runs `scripts/copy-standalone.mjs`):
 *
 *   node scripts/package-deploy.mjs
 *   node scripts/package-deploy.mjs --env=/path/to/.env.production
 *
 * Produces `.next/deploy/` containing a fully self-contained runtime:
 *   server.js + start.cjs + .next/ (incl. static) + node_modules
 *   (with Prisma query engines for every binaryTarget) + public/ + db/
 *   + .env (generated or provided) + .env.example
 *
 * The package never contains a developer .env (dev DATABASE_URL paths would
 * break on the host) and never overwrites the production database when the
 * host already has one. Upload the folder (or its zip) into the cPanel
 * application root and start the app with startup file `start.cjs`.
 * Nothing is installed or built on the host.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const standaloneDir = path.join(projectRoot, ".next", "standalone");
const deployRoot =
  process.env.STANDALONE_DEPLOY_DIR && !process.env.STANDALONE_DEPLOY_DIR.startsWith(projectRoot)
    ? path.resolve(projectRoot, process.env.STANDALONE_DEPLOY_DIR)
    : path.join(projectRoot, ".next", "deploy");

const envArg = process.argv.find((a) => a.startsWith("--env="));
const envSource = envArg ? path.resolve(envArg.slice("--env=".length)) : null;
/** First-boot DB seed is OPT-IN: extracting a package that carries db/custom.db
 *  over an existing host could overwrite the production database. Operators who
 *  really want a bundled seed for fresh hosts must pass --with-db explicitly. */
const withDb = process.argv.includes("--with-db");
const envProductionCandidate = path.join(projectRoot, ".env.production");

function exists(target) {
  try {
    fs.accessSync(target);
    return true;
  } catch {
    return false;
  }
}

function copyDir(source, destination) {
  if (!exists(source)) return;
  fs.cpSync(source, destination, {
    recursive: true,
    force: true,
    dereference: true,
  });
}

function fail(message) {
  console.error(`[PACKAGE-DEPLOY] FAILED: ${message}`);
  process.exitCode = 1;
}

function main() {
  // ── Preconditions ──────────────────────────────────────────────────────
  if (!exists(path.join(standaloneDir, "server.js"))) {
    return fail(
      `${standaloneDir}/server.js not found. Run "npm run build" first.`
    );
  }
  if (!exists(path.join(standaloneDir, ".next", "BUILD_ID"))) {
    return fail("standalone .next/BUILD_ID missing — build output incomplete.");
  }

  const buildId = fs
    .readFileSync(path.join(standaloneDir, ".next", "BUILD_ID"), "utf8")
    .trim();

  // ── Fresh deploy folder ────────────────────────────────────────────────
  if (exists(deployRoot)) {
    fs.rmSync(deployRoot, { recursive: true, force: true });
  }
  fs.mkdirSync(deployRoot, { recursive: true });

  // Copy the complete standalone runtime (server.js, .next, node_modules,
  // package.json, public/, static already merged by copy-standalone.mjs).
  for (const entry of fs.readdirSync(standaloneDir, { withFileTypes: true })) {
    if (entry.name === ".env" || entry.name.startsWith(".env.")) continue;
    copyDir(
      path.join(standaloneDir, entry.name),
      path.join(deployRoot, entry.name)
    );
  }

  // ── Boot wrapper ───────────────────────────────────────────────────────
  fs.copyFileSync(
    path.join(projectRoot, "start.cjs"),
    path.join(deployRoot, "start.cjs")
  );

  // ── Environment file ───────────────────────────────────────────────────
  // Never ship the developer .env. A generated .env with a random AUTH_SECRET
  // is equally dangerous: extracting it over the host's .env would silently
  // discard BOT_TOKEN_ENCRYPTION_KEY (saved bot tokens become undecryptable)
  // and NEXT_PUBLIC_SITE_URL. So .env lands in the package ONLY when the
  // operator explicitly provides --env=... or a project .env.production.
  // Otherwise the package ships .env.example only — the host keeps its own .env.
  let envChosen = "(none — host keeps its own .env; see .env.example)";

  if (envSource) {
    if (!exists(envSource)) {
      return fail(`--env file not found: ${envSource}`);
    }
    fs.copyFileSync(envSource, path.join(deployRoot, ".env"));
    envChosen = path.basename(envSource);
  } else if (exists(envProductionCandidate)) {
    fs.copyFileSync(envProductionCandidate, path.join(deployRoot, ".env"));
    envChosen = ".env.production";
  }

  if (exists(path.join(projectRoot, ".env.example"))) {
    fs.copyFileSync(
      path.join(projectRoot, ".env.example"),
      path.join(deployRoot, ".env.example")
    );
  }

  // ── Bundled database (first-boot seed; OPT-IN via --with-db) ───────────
  // Default: NOT bundled. A package that carries db/custom.db, extracted over
  // an existing host, would overwrite the production database.
  //
  // With --with-db the package carries db/custom.db.fresh-seed instead: a
  // SCHEMA-ONLY database built right here by `prisma db push` against a
  // temporary file — zero user rows, no fake data. It is inert: the runtime
  // bootstrap only copies it into place on a brand-new host (no db/custom.db)
  // with VILASENTO_ALLOW_FRESH_DB=true. Existing hosts never touch it.
  if (withDb) {
    const seedPath = path.join(deployRoot, "db", "custom.db.fresh-seed");
    fs.mkdirSync(path.dirname(seedPath), { recursive: true });
    if (exists(seedPath)) fs.rmSync(seedPath, { force: true });
    console.log("[PACKAGE-DEPLOY] Building schema-only seed via prisma db push …");
    const push = spawnSync("npx", ["prisma", "db", "push", "--skip-generate", "--accept-data-loss"], {
      cwd: projectRoot,
      env: { ...process.env, DATABASE_URL: "file:" + seedPath },
      encoding: "utf8",
    });
    const seedStats = exists(seedPath) ? fs.statSync(seedPath) : null;
    if (push.status !== 0 || !seedStats || seedStats.size <= 0) {
      console.error(push.stderr?.slice(-800) || push.stdout?.slice(-400) || "prisma db push failed");
      return fail("Failed to build the schema-only seed database (--with-db).");
    }
    console.log(
      "[PACKAGE-DEPLOY] db/custom.db.fresh-seed bundled (" + Math.round(seedStats.size / 1024) + " KB, schema-only, no rows). " +
      "Activation on the host: VILASENTO_ALLOW_FRESH_DB=true on a brand-new host only."
    );
  } else {
    console.log(
      "[PACKAGE-DEPLOY] db/custom.db NOT bundled (safe default). The host's own database is used. " +
      "For a fresh-host seed pass --with-db (ships db/custom.db.fresh-seed, schema-only)."
    );
  }

  fs.mkdirSync(path.join(deployRoot, "tmp"), { recursive: true });

  // ── Verification ───────────────────────────────────────────────────────
  const clientDir = path.join(
    deployRoot,
    "node_modules",
    ".prisma",
    "client"
  );
  const engines = exists(clientDir)
    ? fs
        .readdirSync(clientDir)
        .filter(
          (f) =>
            f.startsWith("libquery_engine") ||
            f.startsWith("query_engine") ||
            f.startsWith("libquery_engine-") ||
            f.endsWith(".node") ||
            f.endsWith(".so") ||
            f.endsWith(".dylib") ||
            f.endsWith(".dll")
        )
    : [];
  const linuxEngines = engines.filter(
    (f) => f.includes("linux") || f.includes("debian") || f.includes("rhel")
  );

  console.log("[PACKAGE-DEPLOY] Prisma engines bundled:");
  for (const e of engines) console.log(`  - ${e}`);
  if (engines.length === 0) {
    return fail("No Prisma query engine found in the deploy package.");
  }
  if (linuxEngines.length === 0) {
    return fail(
      "No Linux Prisma engine in the deploy package — check binaryTargets in prisma/schema.prisma."
    );
  }

  const verify = spawnSync(
    process.execPath,
    [path.join(projectRoot, "scripts", "verify-prisma-client.mjs"), "--deploy-root"],
    {
      cwd: projectRoot,
      env: { ...process.env, STANDALONE_DEPLOY_DIR: deployRoot },
      encoding: "utf8",
    }
  );
  if (verify.status !== 0) {
    process.stdout.write(verify.stdout || "");
    process.stderr.write(verify.stderr || "");
    return fail("Prisma Client verification inside the deploy package failed.");
  }
  process.stdout.write(verify.stdout || "");

  // ── Optional zip ───────────────────────────────────────────────────────
  let zipPath = null;
  const zip = spawnSync(
    "zip",
    ["-rq", `villasento-deploy-${buildId}.zip`, "."],
    { cwd: deployRoot, encoding: "utf8" }
  );
  if (zip.status === 0) {
    zipPath = path.join(deployRoot, `villasento-deploy-${buildId}.zip`);
  } else {
    console.warn(
      "[PACKAGE-DEPLOY] 'zip' CLI unavailable — the ready folder is in .next/deploy; compress it manually (e.g. right-click → Compress on Windows)."
    );
  }

  const sizeOf = (p) => {
    let total = 0;
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else total += fs.statSync(full).size;
      }
    };
    try {
      walk(p);
    } catch {}
    return total;
  };

  console.log("VillaSento zero-install deploy package assembled.");
  console.log(`  Deploy folder : ${deployRoot}`);
  console.log(`  Deploy zip    : ${zipPath ?? "(manual compression needed)"}`);
  console.log(`  Build ID      : ${buildId}`);
  console.log(`  Runtime size  : ${(sizeOf(deployRoot) / 1024 / 1024).toFixed(1)} MB (zip excluded)`);
  console.log(`  .env source   : ${envChosen}`);
  console.log(`  Bundled DB    : ${exists(path.join(deployRoot, "db", "custom.db.fresh-seed")) ? "db/custom.db.fresh-seed (schema-only seed, --with-db)" : "(not bundled — host DB used)"}`);
  console.log("  Host startup  : cPanel → Setup Node.js App → Application startup file = start.cjs");
}

main();
