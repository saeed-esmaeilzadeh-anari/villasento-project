import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser, requireUser } from "@/server/session";
import * as Requests from "@/server/services/requests";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/requests/[id] — detail (owner sees real phone, others masked) */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const viewer = await getCurrentUser();
  return ok(await Requests.requestDetail(id, viewer?.id ?? null));
});

const closeSchema = z.object({ status: z.enum(["FULFILLED", "CLOSED"]) });

/** PATCH /api/requests/[id] — requester closes / marks fulfilled */
export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await parseBody(req, closeSchema);
  return ok(await Requests.closeRequest(user, id, body.status));
});
