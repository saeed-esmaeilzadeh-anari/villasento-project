import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const EXPECTED_PRISMA_VERSION = "6.19.3";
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
  supportConversation: [
    "findMany", "findUnique", "count", "create", "update", "aggregate", "groupBy",
  ],
  supportMessage: [
    "findMany", "findUnique", "count", "create", "updateMany", "update",
  ],
  // The Growth dashboard calls these delegates on its first GET. Verifying
  // them here prevents an old standalone Prisma Client from passing build
  // verification and failing later as a generic TypeError/HTTP 500.
  growthGoogleConnection: ["findUnique", "updateMany", "upsert"],
  growthSyncRun: ["findFirst", "findMany", "create", "update"],
  growthSearchDaily: ["findMany", "upsert"],
  growthKeywordOpportunity: ["findMany", "groupBy", "findUnique", "create", "update"],
  growthAiSuggestion: ["findMany", "findUnique", "update"],
  growthContentDraft: ["findMany", "findUnique", "create", "update"],
  growthShareLink: ["findUnique", "create", "findMany", "update"],
  growthCampaignDaily: ["upsert", "findMany", "groupBy"],
  growthEventDaily: ["upsert", "findMany"],
  marketingLead: ["findMany", "findUnique", "count", "create", "update", "groupBy"],
  marketingConsent: ["findMany", "create", "count"],
  leadHistoryEvent: ["findMany", "create"],
  marketingTemplate: ["findMany", "findUnique", "create", "update"],
  marketingCampaign: ["findMany", "findUnique", "create", "update", "count"],
  campaignRecipient: ["findMany", "create", "updateMany", "count"],
  outboundMessage: ["findMany", "create", "update", "updateMany", "count"],
  messageSuppression: ["findMany", "findUnique", "upsert", "delete"],
  leadOpportunity: ["findMany", "findUnique", "create", "update"],
};
const requiredLinuxEngines = [
  "libquery_engine-debian-openssl-3.0.x.so.node",
  "libquery_engine-debian-openssl-1.1.x.so.node",
  "libquery_engine-debian-openssl-1.0.x.so.node",
  "libquery_engine-rhel-openssl-3.0.x.so.node",
  "libquery_engine-rhel-openssl-1.1.x.so.node",
  "libquery_engine-rhel-openssl-1.0.x.so.node",
];

let prisma;
try {
  const resolvedClient = requireFromRuntime.resolve("@prisma/client");
  const clientModule = requireFromRuntime("@prisma/client");
  const { PrismaClient, Prisma } = clientModule;
  const actualVersion = Prisma?.prismaVersion?.client;

  if (actualVersion !== EXPECTED_PRISMA_VERSION) {
    throw new Error(
      "Expected Prisma Client " + EXPECTED_PRISMA_VERSION +
      ", found " + (actualVersion ?? "unknown") + " at " + resolvedClient
    );
  }

  const engineDirectory = path.join(runtimeRoot, "node_modules", ".prisma", "client");
  const missingEngines = requiredLinuxEngines.filter(
    (file) => !fs.existsSync(path.join(engineDirectory, file))
  );
  if (missingEngines.length) {
    throw new Error(
      "Standalone Prisma runtime is missing Linux query engines: " +
      missingEngines.join(", ") +
      ". Run prisma generate with the binaryTargets from prisma/schema.prisma and rebuild."
    );
  }

  prisma = new PrismaClient();
  const missing = [];
  for (const [delegateName, methods] of Object.entries(required)) {
    const delegate = prisma[delegateName];
    for (const method of methods) {
      if (typeof delegate?.[method] !== "function") {
        missing.push(delegateName + "." + method);
      }
    }
  }
  if (missing.length) {
    throw new Error("Prisma Client is missing required delegates or capabilities: " + missing.join(", "));
  }

  if (standalone || deployRoot) {
    for (const file of ["server.js", "server-next.js", "production-bootstrap.cjs", "growth-bootstrap.cjs", "marketing-bootstrap.cjs"]) {
      if (!fs.existsSync(path.join(runtimeRoot, file))) {
        throw new Error("Standalone startup file is missing: " + path.join(runtimeRoot, file));
      }
    }
  }

  if (standalone) {
    for (const file of [".env", ".env.local", ".env.production", "db", "uploads", "tmp"]) {
      if (fs.existsSync(path.join(runtimeRoot, file))) {
        throw new Error("Standalone package contains persistent/secret path: " + file);
      }
    }
  }

  console.log(
    "[PRISMA_CLIENT_VERIFY] OK — Prisma " + actualVersion +
    "; " + (standalone ? "standalone" : deployRoot ? "deploy-root" : "project") +
    " includes support + Growth + marketing delegates and Linux engines."
  );
  console.log("[PRISMA_CLIENT_VERIFY] Resolved client: " + resolvedClient);
} catch (error) {
  console.error("[PRISMA_CLIENT_VERIFY] FAILED");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
} finally {
  if (prisma) {
    await prisma.$disconnect().catch((error) => {
      console.error("[PRISMA_CLIENT_VERIFY] Disconnect warning:", error?.message || error);
    });
  }
}
