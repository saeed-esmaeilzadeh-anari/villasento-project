import { NextResponse } from "next/server";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import { z } from "zod";
import * as Marketing from "@/server/services/marketing";

/**
 * Dedicated admin API for the «بازاریابی و جذب سرنخ» (Smart Lead CRM)
 * module — same pattern as /api/admin/retargeting and /api/admin/bots.
 *
 * GET  /api/admin/marketing?view=overview|leads|lead|campaigns|campaign|
 *                              templates|consents|suppressions|providers|
 *                              opportunities|automation|audit
 * POST /api/admin/marketing  { action, id?, values?, data? }
 *
 * Role checks live inside the service facade (ADMIN / SUPER_ADMIN).
 * No credential ever appears in a response — provider status only exposes
 * configured/enabled booleans and hints.
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireUser();
  const sp = new URL(req.url).searchParams;
  switch (sp.get("view") ?? "overview") {
    case "overview":
      return ok(await Marketing.getOverview(user, Number(sp.get("days") ?? 14) || 14));
    case "leads":
      return ok(await Marketing.listLeads(user, {
        q: sp.get("q") ?? undefined,
        status: sp.get("status") ?? "ALL",
        source: sp.get("source") ?? "ALL",
        city: sp.get("city") ?? undefined,
        consent: sp.get("consent") ?? "ALL",
        from: sp.get("from") ?? undefined,
        to: sp.get("to") ?? undefined,
        page: Number(sp.get("page") ?? 1) || 1,
        pageSize: Number(sp.get("pageSize") ?? 25) || 25,
        sort: (sp.get("sort") as "createdAt") ?? undefined,
        dir: (sp.get("dir") as "desc") ?? undefined,
      }));
    case "lead":
      return ok(await Marketing.leadDetail(user, sp.get("id") ?? ""));
    case "campaigns":
      return ok({
        campaigns: await Marketing.listCampaigns(user),
        templates: await Marketing.listTemplates(user),
      });
    case "campaign":
      return ok(await Marketing.campaignReport(user, sp.get("id") ?? "", Number(sp.get("page") ?? 1) || 1));
    case "campaign-eligibility":
      return ok(await Marketing.previewEligibility(user, sp.get("id") ?? ""));
    case "templates":
      return ok(await Marketing.listTemplates(user));
    case "consents":
      return ok(await Marketing.listConsents(user, sp.get("leadId") ?? undefined, Number(sp.get("page") ?? 1) || 1));
    case "suppressions":
      return ok(await Marketing.listSuppressions(user, Number(sp.get("page") ?? 1) || 1));
    case "providers":
      return ok(await Marketing.providersHealth(user));
    case "opportunities":
      return ok(await Marketing.listOpportunities(user, {
        status: sp.get("status") ?? "ALL",
        category: sp.get("category") ?? "ALL",
        q: sp.get("q") ?? undefined,
        page: Number(sp.get("page") ?? 1) || 1,
      }));
    case "opportunity-source":
      return ok(await Marketing.opportunitySourceStatus(user));
    case "automation":
      return ok(await Marketing.getAutomationSettings(user));
    case "audit":
      return ok(await Marketing.listAuditLogs(user, Number(sp.get("page") ?? 1) || 1, sp.get("q") ?? undefined));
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

/** POST — action dispatch (leads/consent/templates/campaigns/queue/opportunities/settings). */
export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireUser();
  const body = await parseBody(req, actionSchema);
  const id = body.id ?? "";
  const values = body.values ?? {};
  const data = (body.data ?? {}) as Record<string, unknown>;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  // Sensitive operations are rate-limited per admin.
  if (body.action === "campaign.approve") await limitOrThrow("mkt-approve:" + user.id, 5, 60_000);
  if (body.action === "queue.tick") await limitOrThrow("mkt-tick:" + user.id, 4, 60_000);
  if (body.action === "lead.import") await limitOrThrow("mkt-import:" + user.id, 4, 60_000);

  switch (body.action) {
    // leads
    case "lead.create":
      return ok(await Marketing.createLead(user, {
        phone: String(data.phone ?? ""),
        fullName: (data.fullName as string) ?? null,
        city: (data.city as string) ?? null,
        province: (data.province as string) ?? null,
        propertyType: (data.propertyType as string) ?? null,
        propertyLocation: (data.propertyLocation as string) ?? null,
        listingUrl: (data.listingUrl as string) ?? null,
        category: (data.category as string) ?? null,
        adminNotes: (data.adminNotes as string) ?? null,
        status: data.status as string | undefined,
      }, ip));
    case "lead.update":
      return ok(await Marketing.updateLead(user, id, data));
    case "lead.import":
      return ok(await Marketing.importLeads(user, String(data.csv ?? ""), data.markConsentRequired === true));
    // consent
    case "consent.grant":
      return ok(await Marketing.grantConsent(user, id, typeof data.evidence === "string" ? data.evidence : undefined));
    case "consent.revoke":
      return ok(await Marketing.revokeConsent(user, id, typeof data.detail === "string" ? data.detail : undefined));
    case "suppression.remove":
      return ok(await Marketing.removeSuppression(user, id));
    // templates
    case "template.save":
      return ok(await Marketing.saveTemplate(user, {
        id: typeof data.id === "string" ? data.id : undefined,
        key: typeof data.key === "string" ? data.key : undefined,
        name: String(data.name ?? ""),
        body: String(data.body ?? ""),
        unsubscribeFooter: data.unsubscribeFooter ? String(data.unsubscribeFooter) : undefined,
        enabled: typeof data.enabled === "boolean" ? data.enabled : undefined,
      }));
    case "template.toggle":
      return ok(await Marketing.toggleTemplate(user, id, data.enabled === true));
    // campaigns
    case "campaign.create":
      return ok(await Marketing.createCampaign(user, {
        name: String(data.name ?? ""),
        templateId: String(data.templateId ?? ""),
        channels: Array.isArray(data.channels) ? data.channels.map(String) : ["SMS"],
        audienceFilter: (data.audienceFilter as Record<string, unknown>) ?? {},
        scheduledAt: data.scheduledAt ? String(data.scheduledAt) : null,
        ratePerMinute: data.ratePerMinute ? Number(data.ratePerMinute) : undefined,
        frequencyCapPerDay: data.frequencyCapPerDay ? Number(data.frequencyCapPerDay) : undefined,
        quietHoursEnabled: typeof data.quietHoursEnabled === "boolean" ? data.quietHoursEnabled : undefined,
      }));
    case "campaign.preview":
      return ok(await Marketing.previewEligibility(user, id));
    case "campaign.resolve":
      return ok(await Marketing.resolveRecipients(user, id));
    case "campaign.buildQueue":
      return ok(await Marketing.buildQueue(user, id));
    case "campaign.approve":
      return ok(await Marketing.approveCampaign(user, id));
    case "campaign.pause":
      return ok(await Marketing.pauseCampaign(user, id));
    case "campaign.resume":
      return ok(await Marketing.resumeCampaign(user, id));
    case "campaign.cancel":
      return ok(await Marketing.cancelCampaign(user, id));
    case "campaign.report":
      return ok(await Marketing.campaignReport(user, id, Number(data.page ?? 1) || 1));
    // queue
    case "queue.tick":
      return ok(await Marketing.runQueueTick(user));
    // automation settings
    case "settings.update":
      return ok(await Marketing.updateAutomationSettings(user, values));
    // opportunities
    case "opportunity.add":
      return ok(await Marketing.addOpportunity(user, {
        externalUrl: String(data.externalUrl ?? ""),
        title: (data.title as string) ?? null,
        city: (data.city as string) ?? null,
        district: (data.district as string) ?? null,
        propertyType: (data.propertyType as string) ?? null,
        category: (data.category as string) ?? null,
        priceRaw: (data.priceRaw as string) ?? null,
        meta: (data.meta as Record<string, unknown>) ?? undefined,
        sourceKind: data.sourceKind === "AUTHORIZED_API" ? "AUTHORIZED_API" : "MANUAL",
      }));
    case "opportunity.review":
      return ok(await Marketing.reviewOpportunity(user, id, String(data.action ?? ""), typeof data.notes === "string" ? data.notes : undefined));
    case "opportunity.promote":
      return ok(await Marketing.promoteOpportunity(user, id, String(data.leadId ?? "")));
    default:
      throw badRequest("عملیات نامعتبر است");
  }
});
