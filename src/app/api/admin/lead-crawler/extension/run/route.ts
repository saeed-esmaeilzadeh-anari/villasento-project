import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody } from "@/server/http";
import * as LC from "@/server/lead-crawler/service";

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const body = await parseBody(req, z.object({
    intentId: z.string().min(40).max(80),
    cookie: z.string().min(1).max(4_000),
  }));
  const result = await LC.completeDivarExtensionRun(body.intentId, body.cookie);
  // Run intents return { manifest, targets }, diagnostic intents return
  // { diagnostic } — both carry a privacy-safe payload (never the cookie).
  return ok({ manifest: result.manifest, diagnostic: result.diagnostic ?? null });
});
