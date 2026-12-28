import { NextResponse } from "next/server";
import { handler, ok } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as LC from "@/server/lead-crawler/service";

/**
 * Panel polling endpoint for browser-assisted contact retrieval (Divar AND
 * Sheypoor, run-time AND list repair): returns the pending contact tasks for
 * this run. The panel dispatches each task through the extension
 * (CONTACT_FETCH / SHEYPOOR_CONTACT_FETCH) and posts the answers back to
 * /extension/contact-results. `pending` lets the panel close its repair loop
 * when nothing is left unanswered.
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireRole();
  await limitOrThrow("lead-crawler-tasks:" + user.id, 300, 60_000, "درخواست بیش از حد مجاز؛ کمی بعد تلاش کنید.");
  const runId = new URL(req.url).searchParams.get("runId") ?? "";
  return ok({
    tasks: LC.pullContactTasks(runId),
    pending: LC.countPendingContactTasks(runId),
  });
});
