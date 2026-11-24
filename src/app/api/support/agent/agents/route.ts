import { handler, ok, forbidden } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { assignableAgents, isSupportAgent } from "@/server/services/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/agent/agents — assignable support agents with live status */
export const GET = handler(async () => {
  const user = await getCurrentUser();
  if (!user || !isSupportAgent(user)) throw forbidden("این بخش فقط برای کارشناسان پشتیبانی است");
  return ok({ items: await assignableAgents() });
});
