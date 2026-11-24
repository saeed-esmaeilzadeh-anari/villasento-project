import { handler, ok, parseBody, forbidden, unauthorized } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { agentHeartbeat, isSupportAgent, onlineAgents } from "@/server/services/support";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/presence — real online status of support agents */
export const GET = handler(async () => {
  return ok({ agents: await onlineAgents() });
});

/** POST /api/support/presence — agent heartbeat / availability change */
export const POST = handler(async (req: Request) => {
  const user = await getCurrentUser();
  if (!user) throw unauthorized("برای آنلاین شدن در پشتیبانی ابتدا وارد حساب کاربری شوید");
  if (!isSupportAgent(user)) throw forbidden("این حساب مجوز کارشناس پشتیبانی را ندارد");
  const body = await parseBody(req, z.object({
    availability: z.enum(["AVAILABLE", "BUSY", "OFFLINE"]).optional(),
  }));
  return ok(await agentHeartbeat(user, body.availability));
});
