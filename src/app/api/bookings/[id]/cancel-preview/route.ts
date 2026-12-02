import { handler, ok } from "@/server/http";
import { requireUser } from "@/server/session";
import * as Bookings from "@/server/services/bookings";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/bookings/[id]/cancel-preview — honest penalty preview before cancelling */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return ok(await Bookings.cancelPreview(user, id));
});
