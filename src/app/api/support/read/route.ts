import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { resolveIdentity, markRead } from "@/server/services/support";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/support/read — mark conversation read { conversationId } */
export const POST = handler(async (req: Request) => {
  const user = await getCurrentUser();
  const identity = await resolveIdentity(user);
  const body = await parseBody(req, z.object({ conversationId: z.string().min(1).max(64) }));
  return ok(await markRead(identity, body.conversationId));
});
