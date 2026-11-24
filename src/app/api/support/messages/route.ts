import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { resolveIdentity, getThread, sendMessage } from "@/server/services/support";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/messages?conversationId=&before= — paged history */
export const GET = handler(async (req: Request) => {
  const user = await getCurrentUser();
  const identity = await resolveIdentity(user);
  const sp = new URL(req.url).searchParams;
  const conversationId = sp.get("conversationId");
  if (!conversationId) return ok({ conversation: null, messages: [], hasMore: false });
  return ok(await getThread(identity, conversationId, sp.get("before") ?? undefined));
});

/** POST /api/support/messages — send text or file message */
export const POST = handler(async (req: Request) => {
  const user = await getCurrentUser();
  const identity = await resolveIdentity(user);
  const body = await parseBody(req, z.object({
    conversationId: z.string().min(1).max(64),
    text: z.string().max(2000).optional(),
    messageType: z.enum(["TEXT", "FILE"]).optional(),
    fileRef: z.string().max(120).optional(),
    fileName: z.string().max(120).optional(),
    fileSize: z.number().int().nonnegative().optional(),
    fileMime: z.string().max(80).optional(),
  }));
  return ok(await sendMessage(identity, body));
});
