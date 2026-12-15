import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import * as HostStays from "@/server/services/hostStays";
import { hostStaySchema } from "@/server/schemas/hostStay";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/stays/[id] — full accommodation detail for authorized administrators. */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return ok(await HostStays.getAdminHostStay(user, id));
});

/** PATCH /api/admin/stays/[id] — update accommodation details without changing owner or booking data. */
export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await parseBody(req, hostStaySchema);
  return ok(await HostStays.updateAdminHostStay(user, id, body));
});
