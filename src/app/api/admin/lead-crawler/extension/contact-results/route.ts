import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as LC from "@/server/lead-crawler/service";

/**
 * Panel → server answers for browser-assisted contact tasks (Divar AND
 * Sheypoor, run-time AND list repair). The phone numbers themselves are
 * stored into the run rows (that is the product); repair answers are also
 * appended to phones-repair.jsonl and, once the batch completes, the Excel is
 * regenerated from the merged rows. Tasks not belonging to the run (or with a
 * mismatched ad token) are ignored server-side.
 */
export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireRole();
  await limitOrThrow("lead-crawler-results:" + user.id, 300, 60_000, "درخواست بیش از حد مجاز؛ کمی بعد تلاش کنید.");
  const body = await parseBody(req, z.object({
    runId: z.string().min(8).max(80),
    results: z.array(z.object({
      id: z.string().min(6).max(80),
      token: z.string().min(4).max(40),
      phones: z.array(z.string().min(4).max(24)).max(5),
      reason: z.string().min(2).max(60),
      responseType: z.string().max(60).nullable().optional(),
      httpStatus: z.number().int().nullable().optional(),
    })).min(1).max(10),
  }));
  const result = await LC.pushContactResults(body.runId, body.results);
  return ok(result);
});
