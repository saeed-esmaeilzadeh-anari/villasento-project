import assert from "node:assert/strict";
import { missingGrowthPrismaCapabilities, REQUIRED_GROWTH_PRISMA_METHODS } from "../src/server/growth/prisma-guard.ts";

function makeCompleteClient() {
  const client = {};
  for (const [delegateName, methods] of Object.entries(REQUIRED_GROWTH_PRISMA_METHODS)) {
    client[delegateName] = {};
    for (const method of methods) client[delegateName][method] = () => Promise.resolve();
  }
  return client;
}

const complete = makeCompleteClient();
assert.deepEqual(missingGrowthPrismaCapabilities(complete), []);

const missingAll = missingGrowthPrismaCapabilities({});
assert.ok(missingAll.length > 0);
assert.ok(missingAll.includes("growthGoogleConnection.findUnique"));
assert.ok(missingAll.includes("growthSyncRun.findFirst"));

const staleClient = makeCompleteClient();
delete staleClient.growthGoogleConnection.findUnique;
delete staleClient.growthSyncRun.findFirst;
assert.deepEqual(
  missingGrowthPrismaCapabilities(staleClient),
  ["growthGoogleConnection.findUnique", "growthSyncRun.findFirst"]
);

console.log("Growth Prisma runtime capability tests passed.");
