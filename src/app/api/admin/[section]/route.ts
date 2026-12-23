import { NextResponse } from "next/server";
import { handler, ok, parseBody, badRequest, forbidden } from "@/server/http";
import { requireUser } from "@/server/session";
import * as Admin from "@/server/services/admin";
import * as Stats from "@/server/services/stats";
import * as Users from "@/server/services/users";
import * as Visits from "@/server/services/visits";
import * as Contact from "@/server/services/contact";
import * as Content from "@/server/services/content";
import * as Props from "@/server/services/properties";
import * as Regions from "@/server/services/regions";
import * as Verification from "@/server/services/verification";
import * as Signals from "@/server/services/signals";
import * as SeoAutopilot from "@/server/seo-autopilot/service";
import * as SeoFixes from "@/server/seo-autopilot/fixes";
import * as Growth from "@/server/growth/service";
import { limitOrThrow } from "@/server/rateLimit";
import { z } from "zod";
import { getPaymentGatewayConfigPublic, savePaymentGatewayConfig } from "@/server/services/payment-gateway-settings";

type Ctx = { params: Promise<{ section: string }> };

/**
 * GET /api/admin/[section]
 * overview | charts | recents | users | properties | visits | messages | complaints |
 * agents | articles | banners | faqs | cms | settings | audit | export
 */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { section } = await ctx.params;
  const sp = new URL(req.url).searchParams;

  switch (section) {
    case "overview": return ok(await Stats.overview(user));
    case "charts": return ok(await Stats.charts(user, Number(sp.get("days") ?? 30) || 30));
    case "recents": return ok(await Stats.recents(user));
    case "users": return ok(await Users.listUsers(user, sp.get("q") ?? undefined, sp.get("role") ?? undefined, Number(sp.get("page") ?? 1) || 1));
    case "user": return ok(await Users.userDetail(user, sp.get("id") ?? ""));
    case "properties": return ok({ items: await Admin.adminProperties(user, { status: sp.get("status") ?? "ALL", q: sp.get("q") ?? undefined, tt: sp.get("tt") ?? undefined, from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined }) });
    case "visits": return ok({ items: await Visits.adminVisits(user, sp.get("status") ?? "ALL", sp.get("from") ?? undefined, sp.get("to") ?? undefined) });
    case "messages": return ok({ items: await Contact.adminMessages(user, sp.get("status") ?? "ALL") });
    case "complaints": return ok({ items: await Admin.adminComplaints(user, sp.get("type") ?? "ALL") });
    case "agents": return ok({ items: await Users.listAgents(user) });
    case "articles": return ok({ items: await Content.adminArticles(user) });
    case "banners": return ok({ items: await Content.adminBanners(user) });
    case "faqs": return ok({ items: await Content.adminFaqs(user) });
    case "cms": return ok({ items: await Content.adminCmsPages(user) });
    case "regions": return ok(await Regions.adminListRegions(user, sp.get("q") ?? undefined));
    case "settings": return ok(await Admin.getSettings(user));
    case "payment-gateway": {
      if (!["ADMIN", "SUPER_ADMIN"].includes(user.role)) throw forbidden("فقط مدیران سامانه دسترسی دارند");
      return ok(await getPaymentGatewayConfigPublic());
    }
    case "audit": return ok({ items: await Admin.getAuditLogs(user, sp.get("q") ?? undefined) });
    case "verifications": return ok({ items: await Verification.adminListVerifications(user, sp.get("status") ?? "ALL") });
    case "signals": return ok(await Signals.riskScan(user, { limit: Number(sp.get("limit") ?? 60) || 60 }));
    case "seo-autopilot": return ok(await SeoAutopilot.getSeoAutopilotDashboard(user));
    case "growth": return ok(await Growth.getGrowthDashboard(user));
    case "growth-share-links": return ok(await Growth.listShareLinksAction(user));
    case "export": {
      const res = await Users.exportCsv(user, sp.get("entity") ?? "listings");
      return new NextResponse(res.csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${res.filename}"`,
        },
      });
    }
    default: throw badRequest("بخش نامعتبر است");
  }
});

const actionSchema = z.object({
  action: z.string(),
  id: z.string().optional(),
  reason: z.string().optional(),
  status: z.string().optional(),
  to: z.string().optional(),
  featured: z.boolean().optional(),
  role: z.string().optional(),
  agentId: z.string().nullable().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  reply: z.string().optional(),
  password: z.string().optional(), // admin password reset (set-password)
  enabled: z.boolean().optional(),
  maxUrls: z.number().int().min(10).max(500).optional(),
  autoFix: z.boolean().optional(),
  // AI Growth Engine action fields (all optional, validated in the service)
  clientId: z.string().max(300).optional(),
  clientSecret: z.string().max(300).optional(),
  siteUrl: z.string().max(200).optional(),
  propertyId: z.string().max(100).optional(),
  propertyName: z.string().max(120).optional(),
  targetUrl: z.string().max(500).optional(),
  channel: z.string().max(32).optional(),
  label: z.string().max(120).optional(),
  utmSource: z.string().max(64).optional(),
  utmMedium: z.string().max(64).optional(),
  utmCampaign: z.string().max(64).optional(),
  kind: z.string().max(40).optional(),
  regionName: z.string().max(120).optional(),
  provider: z.string().max(20).optional(),
  text: z.string().max(3500).optional(),
  url: z.string().max(500).optional(),
  feedPath: z.string().max(120).optional(),
  values: z.record(z.string(), z.string()).optional(),
  mode: z.enum(["sandbox", "production"]).optional(),
  sandboxMerchantId: z.string().max(200).optional(),
  productionMerchantId: z.string().max(200).optional(),
  apiBaseUrl: z.string().max(500).optional(),
  paymentBaseUrl: z.string().max(500).optional(),
  callbackBaseUrl: z.string().max(500).optional(),
  timeoutSeconds: z.number().int().min(5).max(60).optional(),
  minimumAmount: z.number().int().positive().optional(),
  maximumAmount: z.number().int().positive().optional(),
});

/** POST /api/admin/[section] — action dispatch */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { section } = await ctx.params;
  const body = await parseBody(req, actionSchema);
  const id = body.id ?? "";

  switch (section) {
    case "payment-gateway": {
      if (!["ADMIN", "SUPER_ADMIN"].includes(user.role)) throw forbidden("فقط مدیران سامانه دسترسی دارند");
      if (body.action === "test") {
        const config = await getPaymentGatewayConfigPublic();
        const configured = config.enabled && (config.mode === "sandbox" ? config.sandboxConfigured : config.productionConfigured);
        return ok({ success: Boolean(configured), mode: config.mode, message: configured ? "تنظیمات پایه کامل است؛ هیچ تراکنشی ایجاد نشد." : "درگاه غیرفعال است یا شناسه پذیرنده محیط انتخاب‌شده تنظیم نشده است." });
      }
      if (body.action === "save") {
        const { action: _action, ...patch } = body;
        return ok(await savePaymentGatewayConfig(user, patch));
      }
      break;
    }
    case "properties": {
      if (body.action === "set-status") return ok(await Admin.setListingStatus(user, id, body.to ?? body.status!, body.reason, body.featured));
      if (body.action === "approve") return ok(await Admin.setListingStatus(user, id, "PUBLISHED"));
      if (body.action === "approve-private") return ok(await Admin.setListingStatus(user, id, "APPROVED"));
      if (body.action === "reject") return ok(await Admin.setListingStatus(user, id, "REJECTED", body.reason));
      if (body.action === "publish") return ok(await Admin.setListingStatus(user, id, "PUBLISHED"));
      if (body.action === "unpublish") return ok(await Admin.setListingStatus(user, id, "APPROVED"));
      if (body.action === "archive") return ok(await Admin.setListingStatus(user, id, "ARCHIVED"));
      if (body.action === "toggle-featured") return ok(await Admin.toggleFeatured(user, id));
      if (body.action === "assign-agent") return ok(await Users.assignAgent(user, id, body.agentId ?? null));
      if (body.action === "delete") return ok(await Admin.adminDeleteProperty(user, id));
      break;
    }
    case "verifications": {
      if (body.action === "set-status") return ok(await Verification.adminSetVerification(user, id, body.to ?? body.status!, body.reason ?? body.reply));
      if (body.action === "verify") return ok(await Verification.adminSetVerification(user, id, "VERIFIED", body.reason ?? body.reply));
      if (body.action === "reject") return ok(await Verification.adminSetVerification(user, id, "REJECTED", body.reason ?? body.reply));
      if (body.action === "request-docs") return ok(await Verification.adminRequestDocuments(user, id, body.reason ?? body.reply));
      break;
    }
    case "users": {
      if (body.action === "toggle-block") return ok(await Users.toggleUserBlock(user, id));
      if (body.action === "set-role") return ok(await Users.setUserRole(user, id, body.role!));
      if (body.action === "set-password") return ok(await Users.setUserPassword(user, id, body.password));
      break;
    }
    case "agents": {
      if (body.action === "upsert") return ok(await Users.upsertAgent(user, body.data as never));
      if (body.action === "toggle-active") return ok(await Users.toggleAgentActive(user, id));
      break;
    }
    case "visits": {
      if (body.action === "update") return ok(await Visits.adminUpdateVisit(user, id, body.data as never));
      break;
    }
    case "messages": {
      if (body.action === "update") return ok(await Contact.adminUpdateMessage(user, id, body.data as never));
      break;
    }
    case "complaints": {
      if (body.action === "reply") return ok(await Admin.replyComplaint(user, id, body.reply ?? "", body.status ?? "RESOLVED"));
      break;
    }
    case "articles": {
      if (body.action === "upsert") {
        const articleData = { ...(body.data ?? {}), ...(id ? { id } : {}) };
        return ok(await Content.upsertArticle(user, articleData as never));
      }
      if (body.action === "delete") return ok(await Content.deleteArticle(user, id));
      if (body.action === "upsert-category") return ok(await Content.upsertArticleCategory(user, body.data as never));
      break;
    }
    case "banners": {
      if (body.action === "upsert") return ok(await Content.upsertBanner(user, body.data as never));
      if (body.action === "delete") return ok(await Content.deleteBanner(user, id));
      break;
    }
    case "faqs": {
      if (body.action === "upsert") return ok(await Content.upsertFaq(user, body.data as never));
      if (body.action === "delete") return ok(await Content.deleteFaq(user, id));
      break;
    }
    case "cms": {
      if (body.action === "upsert") return ok(await Content.upsertCmsPage(user, body.data as never));
      if (body.action === "delete") return ok(await Content.deleteCmsPage(user, id));
      break;
    }
    case "regions": {
      if (body.action === "upsert") return ok(await Regions.upsertRegion(user, { ...((body.data ?? {}) as Regions.RegionUpsertInput), ...(body.id ? { id: body.id } : {}) }));
      if (body.action === "toggle-active") return ok(await Regions.toggleRegionActive(user, id));
      if (body.action === "delete") return ok(await Regions.deleteRegion(user, id));
      break;
    }
    case "settings": {
      if (body.action === "update") return ok(await Admin.updateSettings(user, body.data as Record<string, string>));
      break;
    }
    case "seo-autopilot": {
      if (body.action === "run") {
        await limitOrThrow("seo-autopilot-manual:" + user.id, 2, 60_000, "در هر دقیقه حداکثر دو تحلیل دستی مجاز است.");
        return ok(await SeoAutopilot.runSeoAutopilotForAdmin(user, { trigger: "MANUAL", actorId: user.id }));
      }
      if (body.action === "configure") {
        return ok(await SeoAutopilot.updateSeoAutopilotSettings(user, { enabled: body.enabled, maxUrls: body.maxUrls, autoFix: body.autoFix }));
      }
      if (body.action === "dismiss") return ok(await SeoAutopilot.setSeoFindingStatus(user, id, "DISMISSED"));
      if (body.action === "reopen") return ok(await SeoAutopilot.setSeoFindingStatus(user, id, "OPEN"));
      if (body.action === "fix.apply") {
        await limitOrThrow("seo-autopilot-fix:" + user.id, 10, 60_000, "در هر دقیقه حداکثر ۱۰ اصلاح قابل اعمال است.");
        return ok(await SeoFixes.applyFixForAdmin(user, id));
      }
      if (body.action === "fix.reject") return ok(await SeoFixes.rejectFixForAdmin(user, id));
      if (body.action === "fix.rollback") return ok(await SeoFixes.rollbackFixForAdmin(user, id));
      break;
    }
    case "growth": {
      switch (body.action) {
        // Google connection
        case "google.save-credentials":
          return ok(await Growth.saveGoogleCredentialsAction(user, body.clientId ?? "", body.clientSecret ?? ""));
        case "google.start-connect":
          return ok(await Growth.startGoogleConnect(user));
        case "google.disconnect":
          return ok(await Growth.disconnectGoogleAction(user));
        case "google.select-site":
          return ok(await Growth.selectGscSiteAction(user, body.siteUrl ?? ""));
        case "google.list-ga4-properties":
          return ok(await Growth.listGa4PropertiesAction(user));
        case "google.select-ga4-property":
          return ok(await Growth.selectGa4PropertyAction(user, body.propertyId ?? "", body.propertyName ?? ""));
        // Sync
        case "sync-now":
          return ok(await Growth.syncNowAction(user));
        case "sync.latest":
          return ok(await Growth.latestSyncAction(user));
        // Keyword opportunities
        case "keyword.accept":
          return ok(await Growth.setOpportunityStatusAction(user, id, "ACCEPTED"));
        case "keyword.dismiss":
          return ok(await Growth.setOpportunityStatusAction(user, id, "DISMISSED"));
        // SEO suggestions
        case "seo.generate-suggestions":
          return ok(await Growth.generateSuggestionsAction(user));
        case "seo.apply":
          return ok(await Growth.applySuggestionAction(user, id));
        case "seo.reject":
          return ok(await Growth.rejectSuggestionAction(user, id));
        case "seo.dismiss":
          return ok(await Growth.dismissSuggestionAction(user, id));
        // Content drafts
        case "content.generate":
          return ok(await Growth.generateDraftsAction(user, body.kind, body.regionName));
        case "content.approve":
          return ok(await Growth.approveDraftAction(user, id));
        case "content.reject":
          return ok(await Growth.rejectDraftAction(user, id, body.reason));
        case "content.publish":
          return ok(await Growth.publishDraftAction(user, id));
        // Shares & campaigns
        case "share.create":
          return ok(await Growth.createShareLinkAction(user, {
            propertyId: body.propertyId ?? null,
            targetUrl: body.targetUrl,
            channel: body.channel,
            label: body.label,
            utmSource: body.utmSource,
            utmMedium: body.utmMedium,
            utmCampaign: body.utmCampaign,
          }));
        case "share.social-post":
          return ok(await Growth.generateSocialPostAction(user, body.propertyId ?? id));
        case "share.publish-channel":
          return ok(await Growth.publishToChannelAction(user, body.provider ?? "TELEGRAM", body.text ?? ""));
        // Indexing
        case "indexing.check":
          return ok(await Growth.indexingCheckAction(user));
        case "indexing.submit-sitemap":
          return ok(await Growth.submitSitemapAction(user, body.feedPath));
        case "indexing.inspect-url":
          return ok(await Growth.inspectUrlAction(user, body.url ?? ""));
        // Settings & report
        case "settings.update":
          return ok(await Growth.updateGrowthSettingsAction(user, body.values ?? {}));
        case "report.weekly":
          return ok(await Growth.generateWeeklyReportAction(user));
        default:
          break;
      }
      break;
    }
  }
  throw badRequest("عملیات ناشناخته");
});
