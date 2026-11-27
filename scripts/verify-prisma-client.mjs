import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const standalone = process.argv.includes("--standalone");
const deployRoot = process.argv.includes("--deploy-root");
const runtimeRoot = deployRoot
  ? path.resolve(projectRoot, process.env.STANDALONE_DEPLOY_DIR || path.join(".next", "cpanel-release"))
  : standalone
    ? path.join(projectRoot, ".next", "standalone")
    : projectRoot;

const requireFromRuntime = createRequire(path.join(runtimeRoot, "package.json"));
const generatedClientDir = path.join(runtimeRoot, "node_modules", ".prisma", "client");
const requiredEngine = "libquery_engine-rhel-openssl-1.1.x.so.node";
const required = {
  supportAgent: ["findMany", "count", "upsert"],
  supportConversation: ["findMany", "findUnique", "count", "create", "update", "aggregate", "groupBy"],
  supportMessage: ["findMany", "findUnique", "count", "create", "updateMany", "update"],
};

try {
  const resolvedClient = requireFromRuntime.resolve("@prisma/client");
  const { PrismaClient, Prisma } = requireFromRuntime("@prisma/client");
  const clientVersion = Prisma && Prisma.prismaVersion && Prisma.prismaVersion.client;
  if (clientVersion !== "6.19.3") {
    throw new Error("Expected Prisma Client 6.19.3 but resolved " +
      (clientVersion || "unknown") + " at " + resolvedClient);
  }

  const enginePath = path.join(generatedClientDir, requiredEngine);
  if (!fs.existsSync(enginePath)) {
    throw new Error("Required Linux/RHEL Prisma engine is missing: " + enginePath);
  }

  const schemaPath = path.join(generatedClientDir, "schema.prisma");
  if (!fs.existsSync(schemaPath)) throw new Error("Generated Prisma schema is missing: " + schemaPath);
  const generatedSchema = fs.readFileSync(schemaPath, "utf8");
  for (const modelName of ["SupportAgent", "SupportConversation", "SupportMessage"]) {
    if (!new RegExp("\\bmodel\\s+" + modelName + "\\b").test(generatedSchema)) {
      throw new Error("Generated Prisma schema does not include model " + modelName);
    }
  }

  // Verify delegates without connecting to SQLite or creating a new database.
  const prisma = new PrismaClient();
  const missing = [];
  for (const [delegateName, methods] of Object.entries(required)) {
    const delegate = prisma[delegateName];
    for (const method of methods) {
      if (typeof (delegate && delegate[method]) !== "function") {
        missing.push(delegateName + "." + method);
      }
    }
  }
  if (missing.length) throw new Error("Generated client is missing support delegates: " + missing.join(", "));

  if (process.platform === "win32") {
    const windowsEngine = path.join(generatedClientDir, "query_engine-windows.dll.node");
    if (!fs.existsSync(windowsEngine)) throw new Error("Windows Prisma engine is missing: " + windowsEngine);
  }

  console.log("[PRISMA_CLIENT_VERIFY] OK — version " + clientVersion + "; support delegates and RHEL Linux engine are present.");
  console.log("[PRISMA_CLIENT_VERIFY] Runtime target: " +
    (standalone ? "standalone" : deployRoot ? "cPanel release" : "project"));
  console.log("[PRISMA_CLIENT_VERIFY] Resolved client: " + resolvedClient);
} catch (error) {
  console.error("[PRISMA_CLIENT_VERIFY] FAILED");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
}
