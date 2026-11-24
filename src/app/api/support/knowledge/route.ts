import { handler, ok } from "@/server/http";
import { searchKnowledge } from "@/server/services/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/knowledge?q= — search the real knowledge base (published articles + active FAQs) */
export const GET = handler(async (req: Request) => {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return ok(await searchKnowledge(q));
});
