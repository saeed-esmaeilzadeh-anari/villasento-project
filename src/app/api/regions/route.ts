import { handler, ok } from "@/server/http";
import { featuredRegions, regionTreePublic, searchRegions } from "@/server/services/regions";

/**
 * GET /api/regions — real region data from the database (no hard-coded arrays).
 *   ?q=           search by Persian/Latin/alternative names
 *   ?featured=1   only the main (featured) regions with real listing counts
 *   default       full active tree + real published counts + verified bbox
 */
export const GET = handler(async (req: Request) => {
  const sp = new URL(req.url).searchParams;
  const q = sp.get("q") ?? "";
  const provinceId = sp.get("provinceId") ?? undefined;
  const cityId = sp.get("cityId") ?? undefined;
  const parentId = sp.get("parentId") ?? undefined;
  const type = (sp.get("type") ?? "").split(",").map((value) => value.trim().toUpperCase()).filter(Boolean);
  const excludeType = (sp.get("excludeType") ?? "").split(",").map((value) => value.trim().toUpperCase()).filter(Boolean);
  const hasFilters = Boolean(provinceId || cityId || parentId || type.length || excludeType.length);

  if (q.trim() || hasFilters) {
    return ok({
      items: await searchRegions(q, hasFilters ? 300 : 60, {
        provinceId,
        cityId,
        parentId,
        type: type.length ? type : undefined,
        excludeType: excludeType.length ? excludeType : undefined,
      }),
    });
  }
  if (sp.get("featured") === "1") {
    return ok({ items: await featuredRegions() });
  }
  return ok(await regionTreePublic());
});
