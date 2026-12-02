import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as Requests from "@/server/services/requests";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/requests/[id]/offers — requester (or admin) sees received offers */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return ok({ items: await Requests.requestOffers(user, id) });
});

const respondSchema = z.object({
  offerId: z.string().trim().min(1),
  action: z.enum(["ACCEPT", "REJECT"]),
});

/** POST /api/requests/[id]/offers — introduce a listing, or respond to an offer */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await parseBody(req, respondSchema.or(Requests.createOfferSchema));
  if ("offerId" in body) {
    await limitOrThrow(`offer-respond:${user.id}`, 30, 3600 * 1000);
    return ok(await Requests.respondToOffer(user, body.offerId, body.action));
  }
  await limitOrThrow(`offer-create:${user.id}`, 20, 3600 * 1000);
  return ok(await Requests.createOffer(user, id, body));
});
