import { createRequire } from "node:module";
import path from "node:path";

const projectRoot = process.cwd();
const standalone = process.argv.includes("--standalone");
const deployRoot = process.argv.includes("--deploy-root");
const runtimeRoot = deployRoot
  ? process.env.STANDALONE_DEPLOY_DIR
    ? path.resolve(projectRoot, process.env.STANDALONE_DEPLOY_DIR)
    : projectRoot
  : standalone
    ? path.join(projectRoot, ".next", "standalone")
    : projectRoot;
const requireFromRuntime = createRequire(path.join(runtimeRoot, "package.json"));

const required = {
  supportAgent: ["findMany", "count", "upsert"],
  supportConversation: ["findMany", "findUnique", "count", "create", "update", "aggregate", "groupBy"],
  supportMessage: ["findMany", "findUnique", "count", "create", "updateMany", "update"],
};

let prisma;
try {
  const resolvedClient = requireFromRuntime.resolve("@prisma/client");
  const { PrismaClient } = requireFromRuntime("@prisma/client");
  prisma = new PrismaClient();

  const missing = [];
  for (const [delegateName, methods] of Object.entries(required)) {
    const delegate = prisma[delegateName];
    for (const method of methods) {
      if (typeof delegate?.[method] !== "function") {
        missing.push(`${delegateName}.${method}`);
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Prisma Client is missing support delegates/methods: ${missing.join(", ")}. Run prisma generate and rebuild the complete standalone output.`
    );
  }

  console.log(
    `[PRISMA_CLIENT_VERIFY] OK — ${standalone ? "standalone" : "project"} client includes all support delegates.`
  );
  console.log(`[PRISMA_CLIENT_VERIFY] Resolved client: ${resolvedClient}`);
} catch (error) {
  console.error("[PRISMA_CLIENT_VERIFY] FAILED");
  console.error(error?.stack || error);
  process.exitCode = 1;
} finally {
  if (prisma) {
    await prisma.$disconnect().catch((error) => {
      console.error("[PRISMA_CLIENT_VERIFY] Disconnect warning:", error?.message || error);
    });
  }
}
