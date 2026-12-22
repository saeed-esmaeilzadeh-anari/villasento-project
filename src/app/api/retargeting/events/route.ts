import { NextResponse } from "next/server";
import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import { z } from "zod";
import { recordEvent, anonymousIdFrom } from "@/lib/retargeting/event-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/retargeting/events — first-party event ingest (client-side).
 * Events must be in the approved 14-name catalog; props are scrubbed
 * (PII patterns dropped) before persistence. GA4 forwarding happens
 * client-side in src/lib/analytics/ga4.ts — this endpoint never talks to
 * Google. Rate-limited hard so it cannot be used as a write amplifier.
 */

const eventSchema = z.object({
  name: z.string().min(3).max(40),
  listingId: z.string().max(40).optional(),
  regionId: z.string().max(40).optional(),
  campaignId: z.string().max(40).optional(),
  channel: z.string().max(20).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  await limitOrThrow(`rt-events:${clientIp(req)}`, 60, 60_000);
  const body = await parseBody(req, eventSchema);
  const user = await getCurrentUser();
  const id = await recordEvent({
    name: body.name,
    userId: user?.id ?? null,
    anonymousId: user ? null : anonymousIdFrom(req),
    listingId: body.listingId ?? null,
    regionId: body.regionId ?? null,
    campaignId: body.campaignId ?? null,
    channel: body.channel ?? "SITE",
    props: body.props ?? null,
  });
  return ok({ ok: true, id });
});
