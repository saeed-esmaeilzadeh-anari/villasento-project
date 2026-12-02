import { handler, ok, parseBody, badRequest } from "@/server/http";
import { requireUser } from "@/server/session";
import * as Verification from "@/server/services/verification";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  kind: z.string(),
  evidenceUrl: z.string().max(500).optional().nullable(),
});

/** GET /api/properties/[id]/verification — owner/agent view of this listing's verification rows */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return ok({ items: await Verification.myVerificationRows(user, id) });
});

/** POST /api/properties/[id]/verification — submit or re-submit a verification request */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await parseBody(req, schema);
  if (!Verification.VERIFICATION_KIND_KEYS.includes(body.kind)) throw badRequest("نوع اعتبارسنجی نامعتبر است");
  return ok(await Verification.requestVerification(user, id, body.kind, body.evidenceUrl ?? null));
});
