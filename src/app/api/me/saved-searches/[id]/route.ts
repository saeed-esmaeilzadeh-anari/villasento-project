import { handler, ok } from "@/server/http";
import { requireUser } from "@/server/session";
import * as Hunter from "@/server/services/hunter";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/me/saved-searches/[id] — remove a saved search */
export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return ok(await Hunter.deleteSavedSearch(user, id));
});
