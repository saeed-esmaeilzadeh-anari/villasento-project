/**
 * Detects a stale/generated Prisma Client before support APIs attempt to use
 * delegates that may not exist in the deployed client.
 *
 * This is deliberately a client-shape check only: it performs no database
 * query and never changes the SQLite database.
 */
const SUPPORT_PRISMA_CAPABILITIES: Record<string, readonly string[]> = {
  supportAgent: ["findMany", "count", "upsert"],
  supportConversation: ["findMany", "findUnique", "count", "create", "update", "aggregate", "groupBy"],
  supportMessage: ["findMany", "findUnique", "count", "create", "updateMany", "update"],
};

export function findMissingSupportPrismaCapabilities(client: unknown): string[] {
  const root =
    typeof client === "object" && client !== null
      ? (client as Record<string, unknown>)
      : {};
  const missing: string[] = [];

  for (const [delegateName, methods] of Object.entries(SUPPORT_PRISMA_CAPABILITIES)) {
    const candidate = root[delegateName];
    const delegate =
      typeof candidate === "object" && candidate !== null
        ? (candidate as Record<string, unknown>)
        : {};

    for (const method of methods) {
      if (typeof delegate[method] !== "function") {
        missing.push(`${delegateName}.${method}`);
      }
    }
  }

  return missing;
}

export function assertSupportPrismaCapabilities(client: unknown): void {
  const missing = findMissingSupportPrismaCapabilities(client);
  if (missing.length === 0) return;

  const error = new Error(
    `Generated Prisma Client is outdated; missing support capabilities: ${missing.join(", ")}`
  );
  Object.assign(error, {
    code: "PRISMA_CLIENT_OUTDATED",
    missingCapabilities: missing,
  });
  throw error;
}
