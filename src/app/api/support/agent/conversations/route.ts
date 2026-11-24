import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { agentConversations, assignConversation, setConversationStatus, isSupportAgent } from "@/server/services/support";
import { forbidden } from "@/server/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/agent/conversations — paged list with filters + search (agent scope enforced) */
export const GET = handler(async (req: Request) => {
  const user = await getCurrentUser();
  if (!user || !isSupportAgent(user)) throw forbidden("این بخش فقط برای کارشناسان پشتیبانی است");
  const sp = new URL(req.url).searchParams;
  return ok(await agentConversations(user, {
    status: sp.get("status") ?? undefined,
    category: sp.get("category") ?? undefined,
    assign: (sp.get("assign") as "mine" | "unassigned" | "all" | null) ?? undefined,
    q: sp.get("q") ?? undefined,
    page: Number(sp.get("page") ?? 1) || 1,
  }));
});

const actionSchema = z.object({
  action: z.enum(["assign", "status"]),
  conversationId: z.string().min(1).max(64),
  agentUserId: z.string().max(64).nullable().optional(),
  status: z.string().max(30).optional(),
});

/** PATCH /api/support/agent/conversations — assign / change status / close */
export const PATCH = handler(async (req: Request) => {
  const user = await getCurrentUser();
  if (!user || !isSupportAgent(user)) throw forbidden("این بخش فقط برای کارشناسان پشتیبانی است");
  const body = await parseBody(req, actionSchema);
  if (body.action === "assign") {
    return ok(await assignConversation(user, body.conversationId, body.agentUserId ?? null));
  }
  return ok(await setConversationStatus(user, body.conversationId, body.status ?? ""));
});
