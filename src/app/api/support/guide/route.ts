import { handler, ok } from "@/server/http";
import { guideContent } from "@/server/services/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/guide — «راهنمای ویلاسنتو» tab content: active FAQs + published articles with categories */
export const GET = handler(async () => {
  return ok(await guideContent());
});
