import { NextResponse } from "next/server";
import { handler, ok, parseBody } from "@/server/http";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import { recordFunnelEvent, isFunnelEventKind, normalizeChannel } from "@/server/growth/conversion";
import { z } from "zod";

/**
 * POST /api/growth/track — public, aggregated funnel-event endpoint.
 *
 * Privacy contract (task §8):
 *  - accepts ONLY { kind: SEARCH_USED | FORM_SUCCESS, channel? } — no user
 *    ids, no property ids, no free-form payload, no personal information;
 *  - rate-limited per client IP;
 *  - stored as a per-day aggregate counter — individual events are not
 *    stored, so there is nothing to profile;
 *  - property detail views and contact clicks are NOT accepted here: they
 *    already exist as deduped, real PropertyView rows and would be
 *    double-counted.
 */
const schema = z.object({
  kind: z.string(),
  channel: z.string().optional(),
});

export const POST = handler(async (req: Request) => {
  const body = await parseBody(req, schema);
  if (!isFunnelEventKind(body.kind)) {
    return NextResponse.json({ ok: false, error: "نوع رویداد پشتیبانی نمی‌شود" }, { status: 400 });
  }
  await limitOrThrow(`growth-track:${clientIp(req)}`, 60, 5 * 60_000);
  await recordFunnelEvent(body.kind, normalizeChannel(body.channel));
  return ok({ ok: true });
});
