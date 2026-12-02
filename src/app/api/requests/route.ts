import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import * as Requests from "@/server/services/requests";

/** GET /api/requests — public list of open reverse-market requests */
export const GET = handler(async (req: Request) => {
  const sp = new URL(req.url).searchParams;
  const viewer = await getCurrentUser();
  const num = (k: string) => {
    const v = sp.get(k);
    return v ? Number(v) || undefined : undefined;
  };
  return ok(await Requests.listRequests({
    page: num("page"),
    pageSize: num("pageSize"),
    transactionType: sp.get("tt") ?? undefined,
    propertyType: sp.get("type") ?? undefined,
    cityId: sp.get("cityId") ?? undefined,
  }, viewer?.id));
});

/** POST /api/requests — publish a property request (guests allowed, rate-limited) */
export const POST = handler(async (req: Request) => {
  const user = await getCurrentUser();
  const body = await parseBody(req, Requests.createRequestSchema);
  // Anti-spam: tighter limits for guests, per IP.
  const ip = clientIp(req);
  await limitOrThrow(`request-create:${user ? "u" + user.id : "ip" + ip}`, user ? 5 : 2, 3600 * 1000);
  return ok(await Requests.createRequest(user, body));
});
