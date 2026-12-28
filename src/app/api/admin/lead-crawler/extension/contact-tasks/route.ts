import { NextResponse } from "next/server";
import { handler, ok } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as LC from "@/server/lead-crawler/service";

/**
 * Panel polling endpoint for browser-assisted Divar contact retrieval:
 * returns the pending contact tasks the executor created for this run. The
 * panel dispatches each task through the extension (CONTACT_FETCH) and posts
 * the answers back to /extension/contact-results.
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireRole();
  await limitOrThrow("lead-crawler-tasks:" + user.id, 300, 60_000, "درخواست بیش از حد مجاز؛ کمی بعد تلاش کنید.");
  const runId = new URL(req.url).searchParams.get("runId") ?? "";
  return ok({ tasks: LC.pullContactTasks(runId) });
});
