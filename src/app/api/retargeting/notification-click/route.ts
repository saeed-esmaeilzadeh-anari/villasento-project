import { NextResponse } from "next/server";
import { handler, ok, parseBody } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import { z } from "zod";
import { recordEvent, anonymousIdFrom } from "@/lib/retargeting/event-service";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/retargeting/notification-click — click attribution for push /
 * messenger notifications. Called by the service worker (notificationclick)
 * and by the SPA when it lands with ntf_click=1 URL params. Marks the
 * campaign delivery CLICKED and records the first-party events
 * notification_clicked + campaign_return_visit.
 */

const clickSchema = z.object({
  campaignId: z.string().max(40).optional(), // campaignIdShort
  channel: z.string().max(20).optional(), // TELEGRAM | BALE | WEBPUSH | FCM | ONESIGNAL
  url: z.string().max(500).optional(),
});

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  await limitOrThrow(`rt-click:${clientIp(req)}`, 120, 60_000);
  const body = await parseBody(req, clickSchema).catch(() => ({} as z.infer<typeof clickSchema>));
  const user = await getCurrentUser();

  // Best-effort campaign counter lookup by short public id.
  let internalCampaignId: string | null = null;
  if (body.campaignId) {
    const campaign = await db.retargetingCampaign.findUnique({
      where: { campaignIdShort: body.campaignId.slice(0, 40) },
      select: { id: true },
    }).catch(() => null);
    internalCampaignId = campaign?.id ?? null;
  }

  await recordEvent({
    name: "notification_clicked",
    userId: user?.id ?? null,
    anonymousId: user ? null : anonymousIdFrom(req),
    campaignId: internalCampaignId,
    channel: body.channel ?? "SITE",
    props: { notification_channel: body.channel ?? "SITE" },
  });
  await recordEvent({
    name: "campaign_return_visit",
    userId: user?.id ?? null,
    anonymousId: user ? null : anonymousIdFrom(req),
    campaignId: internalCampaignId,
    channel: body.channel ?? "SITE",
    props: { notification_channel: body.channel ?? "SITE" },
  });

  if (internalCampaignId) {
    await db.retargetingCampaign.update({
      where: { id: internalCampaignId },
      data: { clickedCount: { increment: 1 } },
    }).catch(() => {});
  }
  // Mark the most recent relevant delivery as CLICKED (best-effort).
  if (user) {
    const last = await db.retargetingDelivery.findFirst({
      where: { userId: user.id, campaignId: internalCampaignId ?? undefined, status: "SENT", channel: { not: "IN_APP" } },
      orderBy: { sentAt: "desc" },
    }).catch(() => null);
    if (last) {
      await db.retargetingDelivery.update({
        where: { id: last.id },
        data: { status: "CLICKED", clickedAt: new Date() },
      }).catch(() => {});
    }
  }
  return ok({ ok: true });
});
