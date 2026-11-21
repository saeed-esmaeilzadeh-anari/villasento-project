import { handler, ok } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { stayDetail } from "@/server/services/stays";

/** GET /api/stays/[ref] — stay detail by id or slug (real DB rows) */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ ref: string }> }) => {
  const { ref } = await ctx.params;
  const viewer = await getCurrentUser();
  return ok(await stayDetail(decodeURIComponent(ref), viewer, { countView: false }));
});
