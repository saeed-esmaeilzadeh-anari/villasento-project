import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import * as Hunter from "@/server/services/hunter";
import { z } from "zod";

/** GET /api/me/saved-searches — the user's saved Property Hunter searches */
export const GET = handler(async () => {
  const user = await requireUser();
  return ok({ items: await Hunter.listSavedSearches(user) });
});

const saveSchema = z.object({
  name: z.string().trim().min(1).max(80),
  query: Hunter.savedSearchQuerySchema,
});

/** POST /api/me/saved-searches — save the current search filters */
export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, saveSchema);
  if (process.env.NODE_ENV === "production") {
    await limitOrThrow(`hunter-save:${clientIp(req)}`, 12, 3600 * 1000);
  }
  return ok(await Hunter.saveSearch(user, body));
});
