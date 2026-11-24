import { handler, ok } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { agentStats, isSupportAgent } from "@/server/services/support";
import { forbidden } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/agent/stats — real dashboard numbers for the support panel */
export const GET = handler(async () => {
  const user = await getCurrentUser();
  if (!user || !isSupportAgent(user)) throw forbidden("این بخش فقط برای کارشناسان پشتیبانی است");
  return ok(await agentStats(user));
});
