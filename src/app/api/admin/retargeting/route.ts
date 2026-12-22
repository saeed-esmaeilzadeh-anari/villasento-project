import { NextResponse } from "next/server";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import { z } from "zod";
import * as Retargeting from "@/server/services/retargeting";

/**
 * Dedicated admin API for the «بازاریابی هوشمند و بازگشت مشتری» section
 * (same pattern as /api/admin/bots). SUPER_ADMIN-only inside the service.
 *
 * GET  /api/admin/retargeting?view=overview|campaigns|deliveries|events|consents
 * POST /api/admin/retargeting  { action, id?, values?/data? }
 *
 * Private API keys NEVER appear in any response — only configured/enabled
 * booleans, masks and public identifiers.
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireUser();
  const sp = new URL(req.url).searchParams;
  switch (sp.get("view") ?? "overview") {
    case "overview":
      return ok(await Retargeting.getOverview(user));
    case "campaigns":
      return ok({
        campaigns: await Retargeting.listCampaigns(user),
        audiences: await Retargeting.listAudiencesForAdmin(user),
        templates: await Retargeting.listTemplatesForAdmin(user),
      });
    case "deliveries":
      return ok(await Retargeting.listDeliveries(user, {
        status: sp.get("status") ?? undefined,
        channel: sp.get("channel") ?? undefined,
        campaignId: sp.get("campaignId") ?? undefined,
        q: sp.get("q") ?? undefined,
        page: Number(sp.get("page") ?? 1) || 1,
      }));
    case "events":
      return ok(await Retargeting.getEvents(user, Number(sp.get("days") ?? 14) || 14, Number(sp.get("limit") ?? 60) || 60));
    case "consents":
      return ok(await Retargeting.listConsents(user, Number(sp.get("page") ?? 1) || 1));
    default:
      throw badRequest("نمای نامعتبر است");
  }
});

const actionSchema = z.object({
  action: z.string(),
  id: z.string().optional(),
  values: z.record(z.string(), z.string()).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

/** POST — action dispatch (settings/templates/campaigns/probe/test/sweep/consent). */
export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireUser();
  const body = await parseBody(req, actionSchema);
  const id = body.id ?? "";
  const data = (body.data ?? {}) as Record<string, unknown>;

  // Manual probe/run actions are rate-limited per admin.
  if (body.action === "provider.probe") {
    await limitOrThrow("rt-probe:" + user.id, 4, 60_000);
  }
  if (body.action === "campaign.start") {
    await limitOrThrow("rt-run:" + user.id, 2, 60_000);
  }

  switch (body.action) {
    case "settings.update":
      return ok(await Retargeting.updateSettings(user, (body.values ?? data) as Record<string, string>));
    case "template.save":
      return ok(await Retargeting.saveTemplate(user, {
        key: String(data.key ?? ""),
        title: String(data.title ?? ""),
        body: String(data.body ?? ""),
        urlTemplate: data.urlTemplate ? String(data.urlTemplate) : undefined,
        enabled: typeof data.enabled === "boolean" ? data.enabled : undefined,
      }));
    case "campaign.create":
      return ok(await Retargeting.createCampaign(user, data));
    case "campaign.start":
      return ok(await Retargeting.campaignAction(user, "start", id));
    case "campaign.stop":
      return ok(await Retargeting.campaignAction(user, "stop", id));
    case "campaign.schedule":
      return ok(await Retargeting.campaignAction(user, "schedule", id, String(data.scheduledAt ?? "")));
    case "campaign.delete":
      return ok(await Retargeting.campaignAction(user, "delete", id));
    case "provider.probe":
      return ok(await Retargeting.probeProviders(user));
    case "push.test":
      return ok(await Retargeting.sendTestPush(user, data));
    case "subscriptions.cleanup":
      return ok(await Retargeting.cleanupSubscriptions(user));
    case "consent.revoke":
      return ok(await Retargeting.revokeUserConsent(user, id));
    case "consent.grant":
      return ok(await Retargeting.grantUserConsent(user, id));
    default:
      throw badRequest("عملیات ناشناخته");
  }
});
