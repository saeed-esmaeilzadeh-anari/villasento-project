import assert from "node:assert/strict";
import {
  findMissingSupportPrismaCapabilities,
  assertSupportPrismaCapabilities,
} from "../src/lib/supportPrismaGuard.ts";

const completeClientShape = {
  supportAgent: { findMany() {}, count() {}, upsert() {} },
  supportConversation: {
    findMany() {}, findUnique() {}, count() {}, create() {}, update() {}, aggregate() {}, groupBy() {},
  },
  supportMessage: {
    findMany() {}, findUnique() {}, count() {}, create() {}, updateMany() {}, update() {},
  },
};

assert.deepEqual(findMissingSupportPrismaCapabilities(completeClientShape), []);
assert.doesNotThrow(() => assertSupportPrismaCapabilities(completeClientShape));

const staleClientShape = {
  supportAgent: undefined,
  supportConversation: { findMany() {} },
  supportMessage: { findMany() {} },
};
const missing = findMissingSupportPrismaCapabilities(staleClientShape);
assert.ok(missing.includes("supportAgent.findMany"));
assert.throws(
  () => assertSupportPrismaCapabilities(staleClientShape),
  (error) => error?.code === "PRISMA_CLIENT_OUTDATED" &&
    error?.missingCapabilities?.includes("supportAgent.findMany")
);

console.log("Support Prisma Client guard regression tests passed.");
