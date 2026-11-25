/**
 * Prepare a self-contained Next.js standalone deployment for cPanel.
 *
 * Adds Next.js static assets and public files to .next/standalone, then
 * copies the runtime into the application root. Persistent production data
 * (.env, db/, uploads/, tmp/) is never overwritten by a local build.
 */
import fs from "node:fs/promises";
import path from "node:path";

const projectRoot = process.cwd();
const standaloneDir = path.join(projectRoot, ".next", "standalone");
const staticDir = path.join(projectRoot, ".next", "static");
const publicDir = path.join(projectRoot, "public");
const envFile = path.join(projectRoot, ".env");

const deployDir = process.env.STANDALONE_DEPLOY_DIR
  ? path.resolve(projectRoot, process.env.STANDALONE_DEPLOY_DIR)
  : projectRoot;

// These paths belong to the running environment, not to a build artifact.
const preservedNames = new Set([".env", "db", "uploads", "tmp"]);

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function copyDirectory(source, destination) {
  if (!(await exists(source))) return false;
  await fs.mkdir(destination, { recursive: true });
  await fs.cp(source, destination, {
    recursive: true,
    force: true,
    preserveTimestamps: true,
    dereference: true,
  });
  return true;
}

async function copyFile(source, destination) {
  if (!(await exists(source))) return false;
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(source, destination);
  return true;
}

async function main() {
  if (!(await exists(path.join(standaloneDir, "server.js")))) {
    throw new Error(
      `standalone/server.js was not found: ${standaloneDir}. Run next build first.`
    );
  }
  if (!(await exists(staticDir))) {
    throw new Error(
      `Next static assets were not found: ${staticDir}. Build output is incomplete.`
    );
  }

  await copyDirectory(staticDir, path.join(standaloneDir, ".next", "static"));
  await copyDirectory(publicDir, path.join(standaloneDir, "public"));

  const standaloneEnv = path.join(standaloneDir, ".env");
  if (await copyFile(envFile, standaloneEnv)) {
    console.log(`Environment file copied: ${standaloneEnv}`);
  } else {
    console.warn(`WARNING: root .env was not found: ${envFile}`);
  }

  // Never copy a developer's local SQLite database into a deployment target.
  await fs.mkdir(deployDir, { recursive: true });
  const entries = await fs.readdir(standaloneDir, { withFileTypes: true });

  for (const entry of entries) {
    if (preservedNames.has(entry.name) || entry.name.startsWith(".env.")) {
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

  // Seed only a missing environment file in a separate deployment root.
  // Never copy a database: it must be created/restored by the production owner.
  if (path.resolve(deployDir) !== path.resolve(projectRoot)) {
    const deployEnv = path.join(deployDir, ".env");
    if (!(await exists(deployEnv)) && (await copyFile(envFile, deployEnv))) {
      console.log(`Environment file seeded: ${deployEnv}`);
    }
  }

  const deployedStaticDir = path.join(deployDir, ".next", "static");
  if (!(await exists(deployedStaticDir))) {
    throw new Error(`Static assets were not copied to ${deployedStaticDir}`);
  }

  const buildIdPath = path.join(deployDir, ".next", "BUILD_ID");
  const buildId = (await exists(buildIdPath))
    ? (await fs.readFile(buildIdPath, "utf8")).trim()
    : "BUILD_ID not found in deployment root";

  console.log("VillaSento standalone deployment prepared successfully.");
  console.log(`Deployment root: ${deployDir}`);
  console.log(`Standalone folder: ${standaloneDir}`);
  console.log(
    `Standalone .env: ${(await exists(standaloneEnv)) ? "included" : "MISSING"}`
  );
  console.log(`Build ID: ${buildId}`);
  console.log("Deployment-root .env, db/, uploads/ and tmp/ were preserved.");
}

main().catch((error) => {
  console.error("Standalone deployment preparation failed:");
  console.error(error?.stack || error);
  process.exitCode = 1;
});
