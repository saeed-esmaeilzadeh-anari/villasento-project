import { handler, ok } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { resolveIdentity, bootstrap } from "@/server/services/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/bootstrap — widget init: identity, unread badge, agents online */
export const GET = handler(async () => {
  const user = await getCurrentUser();
  const identity = await resolveIdentity(user);
  return ok(await bootstrap(identity));
});
