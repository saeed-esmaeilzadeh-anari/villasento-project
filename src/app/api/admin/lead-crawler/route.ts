import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as LC from "@/server/lead-crawler/service";

/**
 * Admin panel — Divar/Sheypoor lead crawler (ADMIN & SUPER_ADMIN only).
 *
 * GET  /api/admin/lead-crawler                 → { config, runs }
 * GET  /api/admin/lead-crawler?cities=چالوس    → { cities } (Divar city search)
 * GET  /api/admin/lead-crawler?run=<runId>     → run manifest + first 200 items
 *
 * POST /api/admin/lead-crawler  { action:"run",  source, city, category, ... }
 * POST /api/admin/lead-crawler  { action:"stop", id }
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  await requireRole();
  const sp = new URL(req.url).searchParams;

  if (sp.get("cities")) {
    return ok({ cities: await LC.searchDivarCities(sp.get("cities") ?? "", 8) });
  }
  if (sp.get("run")) {
    const detail = await LC.getRunDetail(sp.get("run") ?? "");
    if (!detail) throw badRequest("اجرای موردنظر یافت نشد");
    return ok(detail);
  }
  return ok({ config: LC.panelConfig(), runs: await LC.listRuns(25) });
});

const runActionSchema = z.object({
  action: z.enum(["run", "stop"]),
  // run fields
  source: z.enum(["divar", "sheypoor", "both"]).optional(),
  city: z.string().max(80).optional(),
  category: z.string().max(60).optional(),
  maxItems: z.number().int().min(1).max(120).optional(),
  maxPages: z.number().int().min(1).max(15).optional(),
  delayMs: z.number().int().min(400).max(10_000).optional(),
  includeImages: z.boolean().optional(),
  // Divar session cookie (operator's OWN account) — memory only, never stored
  divarCookie: z.string().max(4_000).optional(),
  // stop field
  id: z.string().max(80).optional(),
});

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireRole();
  const body = await parseBody(req, runActionSchema);

  if (body.action === "run") {
    await limitOrThrow(
      "lead-crawler-run:" + user.id,
      4,
      60 * 60_000,
      "سقف اجرای خزنده: ۴ بار در هر ساعت. بین اجراها صبر کنید."
    );
    const { manifest } = await LC.startRun(user, body);
    return ok(manifest);
  }

  if (body.action === "stop") {
    if (!body.id) throw badRequest("شناسه اجرا برای توقف لازم است");
    return ok(await LC.stopRun(body.id));
  }

  throw badRequest("عملیات ناشناخته");
});
