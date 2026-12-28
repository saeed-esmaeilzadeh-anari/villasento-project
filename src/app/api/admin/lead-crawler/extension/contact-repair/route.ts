import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as LC from "@/server/lead-crawler/service";

/**
 * List-view phone repair («مشاهده آگهی‌ها»): re-queues every row of a
 * finished run that has no phone as a browser-assist task. The open admin
 * panel performs each retrieval from the operator's own browser (Divar
 * contact_info_v2 / Sheypoor ad page) and posts the answers back to
 * /extension/contact-results; answers are appended to phones-repair.jsonl,
 * merged into the run detail, and the Excel is regenerated when done.
 */
export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireRole();
  await limitOrThrow("lead-crawler-repair:" + user.id, 20, 60_000, "درخواست بیش از حد مجاز؛ کمی بعد تلاش کنید.");
  const body = await parseBody(req, z.object({
    runId: z.string().min(8).max(80),
    maxRows: z.number().int().min(1).max(120).optional(),
  }));
  const result = await LC.startRepairTasks(body.runId, body.maxRows ?? 40);
  return ok(result);
});
