import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody } from "@/server/http";
import * as LC from "@/server/lead-crawler/service";

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const body = await parseBody(req, z.object({
    // Empty cookie is valid for sheypoor-only runs (needDivar:false): the
    // service skips Divar-session requirements by intent source.
    cookie: z.string().max(4_000).optional(),
    // Sheypoor session relay (auth-looking cookie names only, sanitized in
    // the service). Optional: anonymous Sheypoor runs stay supported.
    sheypoorCookie: z.string().max(4_000).optional(),
    intentId: z.string().min(40).max(80),
  }));
  const result = await LC.completeDivarExtensionRun(body.intentId, body.cookie ?? "", body.sheypoorCookie ?? "");
  // Run intents return { manifest, targets }, diagnostic intents return
  // { diagnostic } — both carry a privacy-safe payload (never the cookie).
  return ok({ manifest: result.manifest, diagnostic: result.diagnostic ?? null });
});
