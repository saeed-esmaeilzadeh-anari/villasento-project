import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import { assistantReply } from "@/server/services/assistant";
import { z } from "zod";

const schema = z.object({
  message: z.string().trim().min(1, "پیام خالی است").max(1000),
});

/**
 * POST /api/assistant — Persian AI assistant with real-DB RAG and graceful
 * deterministic fallback. Available to guests; IP rate-limited.
 */
export const POST = handler(async (req: Request) => {
  const body = await parseBody(req, schema);
  const user = await getCurrentUser();
  const ip = clientIp(req);
  await limitOrThrow(`assistant:${user ? "u" + user.id : "ip" + ip}`, 20, 10 * 60 * 1000);
  return ok(await assistantReply(body.message));
});
