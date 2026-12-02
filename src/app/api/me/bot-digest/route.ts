import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import { db } from "@/lib/db";
import { z } from "zod";

/** GET /api/me/bot-digest — digest opt-in state per connected bot chat */
export const GET = handler(async () => {
  const user = await requireUser();
  const bindings = await db.botChatBinding.findMany({
    where: { userId: user.id, status: "ACTIVE" },
    select: { id: true, provider: true, chatTitle: true, digestOptIn: true },
  });
  return ok({ items: bindings });
});

const bodySchema = z.object({
  digestOptIn: z.boolean(),
  bindingId: z.string().optional(), // omitted = apply to all my active chats
});

/** POST /api/me/bot-digest — opt in/out of the weekly digest (explicit consent) */
export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, bodySchema);
  const where = body.bindingId
    ? { id: body.bindingId, userId: user.id, status: "ACTIVE" }
    : { userId: user.id, status: "ACTIVE" };
  const res = await db.botChatBinding.updateMany({ where, data: { digestOptIn: body.digestOptIn } });
  return ok({ ok: true, updated: res.count });
});
