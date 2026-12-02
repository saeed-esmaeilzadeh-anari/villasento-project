import { handler, ok } from "@/server/http";
import { requireUser } from "@/server/session";
import * as Requests from "@/server/services/requests";

/** GET /api/me/requests — my reverse-market requests with received offers */
export const GET = handler(async () => {
  const user = await requireUser();
  return ok({ items: await Requests.myRequests(user, true) });
});
