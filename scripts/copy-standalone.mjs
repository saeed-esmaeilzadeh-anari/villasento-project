/**
 * Build a clean, self-contained cPanel upload directory.
 * Output: .next/cpanel-release/
 * Never packages .env, db/, uploads/, uploads-private/ or tmp/.
 */
import fs from "node:fs/promises";
import path from "node:path";

const projectRoot = process.cwd();
const standaloneDir = path.join(projectRoot, ".next", "standalone");
const staticDir = path.join(projectRoot, ".next", "static");
const publicDir = path.join(projectRoot, "public");
const generatedPrismaClientDir = path.join(projectRoot, "node_modules", ".prisma", "client");
const deployDir = path.resolve(
  projectRoot,
  process.env.STANDALONE_DEPLOY_DIR || path.join(".next", "cpanel-release")
);

const relativeDeployPath = path.relative(projectRoot, deployDir);
if (!relativeDeployPath || relativeDeployPath.startsWith("..") || path.isAbsolute(relativeDeployPath)) {
  throw new Error("STANDALONE_DEPLOY_DIR must be a separate directory inside the project root.");
}

const excludedNames = new Set([".env", "db", "uploads", "uploads-private", "tmp"]);

async function exists(target) {
  try { await fs.access(target); return true; } catch { return false; }
}

async function copyDirectory(source, destination) {
  if (!(await exists(source))) throw new Error("Required directory is missing: " + source);
  await fs.mkdir(destination, { recursive: true });
  await fs.cp(source, destination, {
    recursive: true, force: true, preserveTimestamps: true, dereference: true,
  });
}

async function main() {
  if (!(await exists(path.join(standaloneDir, "server.js")))) {
    throw new Error("standalone/server.js was not found: " + standaloneDir);
  }
  if (!(await exists(staticDir))) throw new Error("Next static assets were not found: " + staticDir);

  await copyDirectory(staticDir, path.join(standaloneDir, ".next", "static"));
  await copyDirectory(publicDir, path.join(standaloneDir, "public"));

  // Next output tracing can omit generated Prisma engines on Windows.
  // Copy the exact generated client after next build, including Linux engine assets.
  await copyDirectory(
    generatedPrismaClientDir,
    path.join(standaloneDir, "node_modules", ".prisma", "client")
  );

  const standaloneClientPackage = path.join(
    standaloneDir, "node_modules", "@prisma", "client", "package.json"
  );
  if (!(await exists(standaloneClientPackage))) {
    throw new Error("@prisma/client is missing from standalone output: " + standaloneClientPackage);
  }

  // Never ship local credentials. Production credentials remain in the host's .env.
  await fs.rm(path.join(standaloneDir, ".env"), { force: true });

  const requiredLinuxEngine = path.join(
    standaloneDir, "node_modules", ".prisma", "client",
    "libquery_engine-rhel-openssl-1.1.x.so.node"
  );
  if (!(await exists(requiredLinuxEngine))) {
    throw new Error(
      "Linux Prisma engine is missing: " + requiredLinuxEngine +
      ". Run prisma generate with binaryTargets including rhel-openssl-1.1.x."
    );
  }

  // Recreate only the generated release directory.
  await fs.rm(deployDir, { recursive: true, force: true });
  await fs.mkdir(deployDir, { recursive: true });

  const entries = await fs.readdir(standaloneDir, { withFileTypes: true });
  for (const entry of entries) {
    if (excludedNames.has(entry.name) || entry.name.startsWith(".env")) continue;
    await fs.cp(path.join(standaloneDir, entry.name), path.join(deployDir, entry.name), {
      recursive: true, force: true, preserveTimestamps: true, dereference: true,
    });
  }

  const requiredReleaseFiles = [
    path.join(deployDir, "server.js"),
    path.join(deployDir, ".next", "static"),
    path.join(deployDir, "node_modules", "@prisma", "client", "package.json"),
    path.join(deployDir, "node_modules", ".prisma", "client", "libquery_engine-rhel-openssl-1.1.x.so.node"),
  ];
  for (const file of requiredReleaseFiles) {
    if (!(await exists(file))) throw new Error("Release validation failed; missing: " + file);
  }

  for (const name of excludedNames) {
    if (await exists(path.join(deployDir, name))) {
      throw new Error("Release must not contain persistent host data: " + name);
    }
  }

  const instructions = [
    "VILASENTO - CPANEL STANDALONE RELEASE",
    "",
    "Upload the CONTENTS of this directory into the existing cPanel Node.js application root.",
    "Keep the existing host .env and db/ directory. Do not delete or overwrite .env, db/, uploads/, uploads-private/ or tmp/.",
    "The production DATABASE_URL must continue to point to the existing SQLite database.",
    "Startup file: server.js",
    "After uploading, use cPanel Restart only. Do not run npm, npx or Prisma commands on the host.",
    "",
    "This release includes Prisma Client 6.19.3 and the Linux RHEL OpenSSL 1.1 query engine.",
    "The app completes the missing support-chat and Faq schema additively at startup.",
  ].join("\n");
  await fs.writeFile(path.join(deployDir, "UPLOAD-INSTRUCTIONS.txt"), instructions, "utf8");

  const buildIdPath = path.join(deployDir, ".next", "BUILD_ID");
  const buildId = (await exists(buildIdPath)) ? (await fs.readFile(buildIdPath, "utf8")).trim() : "not found";
  console.log("VillaSento cPanel standalone release prepared.");
  console.log("Release directory: " + deployDir);
  console.log("Build ID: " + buildId);
  console.log("Prisma Linux engine: rhel-openssl-1.1.x");
  console.log("Host .env/database/uploads were excluded and remain untouched.");
}

main().catch((error) => {
  console.error("[STANDALONE_RELEASE_FAILED]", error?.stack || error);
  process.exitCode = 1;
});
