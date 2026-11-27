/**
 * VillaSento — Build a fully self-contained standalone deployment bundle.
 *
 * Produces `dist/villasento-deploy-<BUILD_ID>.zip`: a zip that runs on any
 * Linux host with Node.js alone — NO `npm ci`, NO `prisma generate`,
 * NO `prisma db push`, NO build step on the host. Everything travels inside:
 *
 *   - Next.js standalone runtime (server.js + traced node_modules + .next)
 *   - .next/static and public/
 *   - Prisma Client + query engines for every supported cPanel/Linux target
 *   - Sharp prebuilt Linux binaries (optional image processing)
 *   - prisma/schema.generated.sql + scripts/runtime-db-sync.mjs
 *     (startup schema sync — replaces `prisma db push` on the host)
 *   - scripts/seed-support.mjs, scripts/bootstrap-admin.mjs
 *   - .env.example + DEPLOY.md + .prebuilt-bundle marker
 *
 * Prerequisites: run `npm run build` first (this script re-verifies the
 * important pieces and fails loudly instead of shipping a broken bundle).
 *
 * Usage:  npm run build:bundle
 */
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const projectRoot = process.cwd();
const standaloneDir = path.join(projectRoot, ".next", "standalone");
const staticDir = path.join(projectRoot, ".next", "static");
const distDir = path.join(projectRoot, "dist");
const deployDir = path.join(distDir, "deploy");
const isWindows = process.platform === "win32";

const RUNTIME_SCRIPTS = [
  "scripts/runtime-db-sync.mjs",
  "scripts/verify-prisma-client.mjs",
  "scripts/seed-support.mjs",
  "scripts/bootstrap-admin.mjs",
];

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function copyDirectory(source, destination) {
  await fs.cp(source, destination, { recursive: true, force: true, dereference: true });
}

async function copyFile(source, destination) {
  if (!(await exists(source))) return false;
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(source, destination);
  return true;
}

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd || projectRoot,
      env: options.env || process.env,
      shell: options.shell ?? isWindows,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stdout = "";
    let stderr = "";
    if (options.capture) {
      child.stdout.on("data", (d) => { stdout += d; });
      child.stderr.on("data", (d) => { stderr += d; });
    }
    child.on("error", (error) => resolve({ ok: false, error, stdout, stderr }));
    child.on("close", (code) => resolve({ ok: code === 0, code, stdout, stderr }));
  });
}

function fail(message) {
  console.error(`\n[BUNDLE] FAILED: ${message}`);
  process.exit(1);
}

// ── 0) Verify build inputs ───────────────────────────────────────────────
async function verifyInputs() {
  if (!(await exists(path.join(standaloneDir, "server.js")))) {
    fail(`.next/standalone/server.js not found — run \`npm run build\` first.`);
  }
  if (!(await exists(staticDir))) {
    fail(`.next/static not found — build output is incomplete.`);
  }
  console.log("[BUNDLE] Build inputs verified (standalone + static).");
}

// ── 1) Fresh deploy root via the existing copy-standalone logic ─────────
async function assembleDeployRoot() {
  await fs.rm(deployDir, { recursive: true, force: true });
  await fs.mkdir(deployDir, { recursive: true });
  const result = await run(process.execPath, ["scripts/copy-standalone.mjs"], {
    env: { ...process.env, STANDALONE_DEPLOY_DIR: deployDir },
  });
  if (!result.ok) fail("copy-standalone.mjs failed while assembling the deploy root.");
  if (await exists(path.join(deployDir, ".env"))) {
    fail("Refusing to package a local .env file. Production secrets must remain on the host.");
  }
  for (const entry of await fs.readdir(deployDir)) {
    if (entry.startsWith(".env.")) {
      fail(`Refusing to package environment file: ${entry}`);
    }
  }
  console.log(`[BUNDLE] Deploy root assembled without environment secrets: ${deployDir}`);
}

// ── 2) Schema SQL for runtime sync ───────────────────────────────────────
async function ensureSchemaSql() {
  const schemaSource = path.join(projectRoot, "prisma", "schema.generated.sql");
  if (!(await exists(schemaSource))) {
    console.log("[BUNDLE] prisma/schema.generated.sql missing — generating...");
    const result = await run(process.execPath, ["scripts/generate-schema-sql.mjs"]);
    if (!result.ok) fail("generate-schema-sql.mjs failed.");
  }
  await copyFile(schemaSource, path.join(deployDir, "prisma", "schema.generated.sql"));
  await copyFile(path.join(projectRoot, "prisma", "schema.prisma"), path.join(deployDir, "prisma", "schema.prisma"));
  if (!(await exists(path.join(deployDir, "prisma", "schema.generated.sql")))) {
    fail("schema.generated.sql was not copied into the bundle.");
  }
  console.log("[BUNDLE] Runtime schema SQL included (prisma/schema.generated.sql).");
}

// ── 3) Prisma Client + engines self-healing & verification ───────────────
function parseBinaryTargets() {
  try {
    const schema = fsSync.readFileSync(path.join(projectRoot, "prisma", "schema.prisma"), "utf8");
    const match = schema.match(/binaryTargets\s*=\s*\[([^\]]*)\]/);
    if (!match) return [];
    return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  } catch {
    return [];
  }
}

async function ensurePrismaClient() {
  const deployClientDir = path.join(deployDir, "node_modules", ".prisma", "client");
  const deployPrismaPkg = path.join(deployDir, "node_modules", "@prisma", "client");
  const sourceClientDir = path.join(projectRoot, "node_modules", ".prisma", "client");
  const sourcePrismaPkg = path.join(projectRoot, "node_modules", "@prisma", "client");

  if (!(await exists(deployClientDir)) || !(await exists(deployPrismaPkg))) {
    console.warn("[BUNDLE] Prisma Client not fully traced into standalone — copying from node_modules...");
    if (await exists(sourceClientDir)) await copyDirectory(sourceClientDir, deployClientDir);
    if (await exists(sourcePrismaPkg)) await copyDirectory(sourcePrismaPkg, deployPrismaPkg);
  }

  const targets = parseBinaryTargets();
  const missing = [];
  for (const target of targets) {
    if (target === "native") continue; // host-specific; explicit targets cover it
    const engineFile = path.join(deployClientDir, `libquery_engine-${target}.so.node`);
    if (!(await exists(engineFile))) {
      // Self-heal from the project client (generate always downloads all targets).
      const sourceEngine = path.join(sourceClientDir, `libquery_engine-${target}.so.node`);
      if (await exists(sourceEngine)) {
        await copyFile(sourceEngine, engineFile);
        console.warn(`[BUNDLE] Engine ${target} was missing from the trace — copied manually.`);
      } else {
        missing.push(target);
      }
    }
  }
  if (missing.length > 0) {
    fail(`Prisma query engine(s) missing from the bundle: ${missing.join(", ")}. Run \`npx prisma generate\` and rebuild.`);
  }
  console.log(`[BUNDLE] Prisma engines verified for targets: ${targets.filter((t) => t !== "native").join(", ")}`);
}

// ── 4) Sharp Linux binaries (optional image processing on the host) ──────
async function ensureSharpLinuxBinaries() {
  try {
    const sharpPkgPath = path.join(projectRoot, "node_modules", "sharp", "package.json");
    if (!(await exists(sharpPkgPath))) {
      console.warn("[BUNDLE] sharp not installed locally — skipping Linux binaries (upload processing degrades gracefully).");
      return;
    }
    const sharpVersion = JSON.parse(await fs.readFile(sharpPkgPath, "utf8")).version;
    const tmpDir = path.join(distDir, ".sharp-linux");
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.mkdir(tmpDir, { recursive: true });

    console.log(`[BUNDLE] Fetching sharp@${sharpVersion} Linux binaries (isolated temp prefix)...`);
    const result = await run("npm", [
      "install", "--prefix", tmpDir, "--no-save", "--no-package-lock",
      "--no-audit", "--no-fund", "--os=linux", "--cpu=x64", `sharp@${sharpVersion}`,
    ], { capture: true });

    if (!result.ok) {
      console.warn(`[BUNDLE] Could not fetch Linux sharp binaries (continuing — sharp is optional at runtime): ${result.stderr?.slice(-300) || result.error?.message}`);
      return;
    }

    const imgDir = path.join(tmpDir, "node_modules", "@img");
    const targetDir = path.join(deployDir, "node_modules", "@img");
    let copied = 0;
    if (await exists(imgDir)) {
      for (const entry of await fs.readdir(imgDir, { withFileTypes: true })) {
        if (entry.name.startsWith("sharp-linux-x64") || entry.name.startsWith("sharp-libvips-linux-x64")) {
          await copyDirectory(path.join(imgDir, entry.name), path.join(targetDir, entry.name));
          copied += 1;
        }
      }
    }
    if (copied > 0) console.log(`[BUNDLE] Linux sharp packages included: ${copied}`);
    else console.warn("[BUNDLE] No Linux sharp packages found in temp install (continuing).");
    await fs.rm(tmpDir, { recursive: true, force: true });
  } catch (error) {
    console.warn(`[BUNDLE] sharp Linux binaries step skipped: ${error?.message || error}`);
  }
}

// ── 5) Runtime scripts, env template, docs, markers ──────────────────────
// Pure-JS packages used by the bundled runtime scripts but not imported by
// the app itself (so file tracing does not include them).
const RUNTIME_DEPENDENCIES = ["bcryptjs"];

async function ensureRuntimeDependencies() {
  for (const pkg of RUNTIME_DEPENDENCIES) {
    const target = path.join(deployDir, "node_modules", pkg);
    if (await exists(target)) continue;
    const source = path.join(projectRoot, "node_modules", pkg);
    if (!(await exists(source))) {
      fail(`Runtime dependency "${pkg}" is not installed — run npm install first.`);
    }
    await copyDirectory(source, target);
    console.log(`[BUNDLE] Runtime dependency included: ${pkg}`);
  }
}

async function copyRuntimeExtras() {
  for (const rel of RUNTIME_SCRIPTS) {
    if (!(await copyFile(path.join(projectRoot, rel), path.join(deployDir, rel)))) {
      fail(`Required runtime script missing: ${rel}`);
    }
  }

  if (!(await copyFile(path.join(projectRoot, ".env.example"), path.join(deployDir, ".env.example")))) {
    console.warn("[BUNDLE] .env.example not found in repo root — the bundle has no env template.");
  }
  await copyFile(path.join(projectRoot, "docs", "standalone-deploy.md"), path.join(deployDir, "DEPLOY.md"));

  await fs.mkdir(path.join(deployDir, "db"), { recursive: true });
  await fs.writeFile(path.join(deployDir, "db", ".gitkeep"), "", "utf8");
  await fs.mkdir(path.join(deployDir, "tmp"), { recursive: true });
  await fs.writeFile(path.join(deployDir, "tmp", ".gitkeep"), "", "utf8");

  const buildId = ((await exists(path.join(deployDir, ".next", "BUILD_ID")))
    ? (await fs.readFile(path.join(deployDir, ".next", "BUILD_ID"), "utf8")).trim()
    : "unknown").slice(0, 40);

  await fs.writeFile(
    path.join(deployDir, ".prebuilt-bundle"),
    JSON.stringify(
      {
        buildId,
        generatedAt: new Date().toISOString(),
        node: process.version,
        engines: parseBinaryTargets().filter((t) => t !== "native"),
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
  console.log(`[BUNDLE] Runtime scripts, .env.example, DEPLOY.md and marker written (build ${buildId}).`);
  return buildId;
}

// ── 6) Functional verification of the bundle ─────────────────────────
async function verifyBundle() {
  for (const rel of ["server.js", "package.json", ".next/BUILD_ID", ".next/static"]) {
    if (!(await exists(path.join(deployDir, rel)))) fail(`Bundle verification failed — missing: ${rel}`);
  }
  const result = await run(process.execPath, ["scripts/verify-prisma-client.mjs", "--deploy-root"], {
    capture: true,
    env: {
      ...process.env,
      STANDALONE_DEPLOY_DIR: deployDir,
      DATABASE_URL: process.env.DATABASE_URL || "file:./db/bundle-verify.db",
    },
  });
  const output = `${result.stdout || ""}\n${result.stderr || ""}`;
  if (!result.ok) fail(`Prisma Client verification inside the bundle failed:\n${output.slice(-800)}`);
  if (!output.includes("[PRISMA_CLIENT_VERIFY] OK")) fail("Bundle Prisma Client verification did not report OK.");
  console.log("[BUNDLE] Prisma Client inside the bundle exposes all support delegates ✓");
}

// ── 7) Zip ────────────────────────────────────────────────────────────────
async function zipBundle(buildId) {
  await fs.mkdir(distDir, { recursive: true });
  const zipPath = path.join(distDir, `villasento-deploy-${buildId}.zip`);
  await fs.rm(zipPath, { force: true });

  const withZip = await run("zip", ["-rq", zipPath, "."], { cwd: deployDir, capture: true });
  if (!withZip.ok && isWindows) {
    console.log("[BUNDLE] `zip` unavailable — falling back to PowerShell Compress-Archive...");
    await run(
      "powershell",
      ["-NoProfile", "-Command",
        `Compress-Archive -Path '${deployDir}\\*' -DestinationPath '${zipPath}' -Force`],
      { capture: true }
    );
  } else if (!withZip.ok) {
    console.log("[BUNDLE] `zip` unavailable — falling back to tar (bsdtar creates zip via -a)...");
    await run("tar", ["-a", "-cf", zipPath, "."], { cwd: deployDir, capture: true });
  }

  let zipStat;
  try {
    zipStat = await fs.stat(zipPath);
  } catch {
    fail("Zip archive was not created.");
  }
  console.log(`[BUNDLE] Archive created: ${zipPath} (${(zipStat.size / 1024 / 1024).toFixed(1)} MB)`);
}

// ── Main ──────────────────────────────────────────────────────────────
async function main() {
  console.log("VillaSento — standalone deployment bundle builder");
  await verifyInputs();
  await assembleDeployRoot();
  await ensureSchemaSql();
  await ensurePrismaClient();
  await ensureSharpLinuxBinaries();
  const buildId = await copyRuntimeExtras();
  await ensureRuntimeDependencies();
  await verifyBundle();
  await zipBundle(buildId);

  const total = await fs.readdir(deployDir);
  console.log("\n[BUNDLE] ── Summary ─────────────────────────────────────");
  console.log(`[BUNDLE] Deploy root : ${deployDir}`);
  console.log(`[BUNDLE] Top-level   : ${total.join(", ")}`);
  console.log("[BUNDLE] The host needs ONLY Node.js: upload the zip, extract into the");
  console.log("[BUNDLE] cPanel application root, set .env, Restart — nothing to install.");
}

main().catch((error) => {
  console.error("[BUNDLE] Unexpected failure:");
  console.error(error?.stack || error);
  process.exit(1);
});
