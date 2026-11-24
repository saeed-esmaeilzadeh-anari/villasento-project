import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { resolveIdentity, listConversations, createConversation } from "@/server/services/support";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/conversations — visitor's conversations (last message included) */
export const GET = handler(async () => {
  const user = await getCurrentUser();
  const identity = await resolveIdentity(user);
  return ok(await listConversations(identity));
});

/** POST /api/support/conversations — start a conversation (subject/category optional) */
export const POST = handler(async (req: Request) => {
  const user = await getCurrentUser();
  const identity = await resolveIdentity(user);
  const body = await parseBody(req, z.object({
    subject: z.string().max(120).optional(),
    category: z.string().max(40).optional(),
    guestName: z.string().max(60).optional(),
    guestPhone: z.string().max(20).optional(),
    context: z.object({
      type: z.string().max(20).optional(),
      id: z.string().max(64).optional(),
      title: z.string().max(200).optional(),
      url: z.string().max(300).optional(),
      image: z.string().max(300).optional(),
      step: z.string().max(80).optional(),
      note: z.string().max(300).optional(),
    }).optional(),
  }));
  return ok(await createConversation(identity, body));
});
