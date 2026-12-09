/**
 * Runtime capability guard for the AI Growth Engine Prisma models.
 *
 * Database tables are prepared by growth-bootstrap.cjs. This guard checks a
 * different failure mode: a stale generated Prisma Client whose JavaScript
 * runtime does not expose the Growth model delegates.
 */
export const REQUIRED_GROWTH_PRISMA_METHODS: Record<string, readonly string[]> = {
  growthGoogleConnection: ["findUnique", "updateMany", "upsert"],
  growthSyncRun: ["findFirst", "findMany", "create", "update"],
  growthSearchDaily: ["findMany", "upsert"],
  growthKeywordOpportunity: ["findMany", "groupBy", "findUnique", "create", "update"],
  growthAiSuggestion: ["findMany", "findUnique", "update"],
  growthContentDraft: ["findMany", "findUnique", "create", "update"],
  growthShareLink: ["findUnique", "create", "findMany", "update"],
  growthCampaignDaily: ["upsert", "findMany", "groupBy"],
  growthEventDaily: ["upsert", "findMany"],
};

type PrismaClientLike = Record<string, unknown>;

export function missingGrowthPrismaCapabilities(client: PrismaClientLike): string[] {
  const missing: string[] = [];
  for (const [delegateName, methods] of Object.entries(REQUIRED_GROWTH_PRISMA_METHODS)) {
    const delegate = client[delegateName] as Record<string, unknown> | undefined;
    for (const method of methods) {
      if (typeof delegate?.[method] !== "function") {
        missing.push(delegateName + "." + method);
      }
    }
  }
  return missing;
}
