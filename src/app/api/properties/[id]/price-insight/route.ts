import { handler, ok } from "@/server/http";
import { priceInsightForListing, MIN_SAMPLE } from "@/server/services/priceInsight";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/properties/[id]/price-insight — explainable price analysis from
 * real comparables only. Honest empty state when the sample is small.
 */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const insight = await priceInsightForListing(id);
  return ok({ ...insight, minSample: MIN_SAMPLE });
});
