/**
 * Admin service facade for the «بازاریابی و جذب سرنخ» module — every export
 * is role-checked BEFORE touching data, mirroring services/retargeting.ts.
 *
 * Access model:
 *  - Read surfaces + non-destructive writes: ADMIN or SUPER_ADMIN.
 *  - Campaign approval (real-send gate), full-phone export, suppression
 *    removal, automation settings: SUPER_ADMIN only.
 *  - AGENT / CUSTOMER: forbidden everywhere.
 *  - Credentials NEVER appear in responses — only configured/enabled flags.
 */

import { db } from "@/lib/db";
import { forbidden, notFound } from "@/server/http";
import type { SafeUser } from "@/server/session";
import { setSetting } from "@/server/settings";
import {
  MARKETING_SETTING_KEYS, MARKETING_SETTING_DEFAULTS,
  LEAD_STATUS_LABELS, LEAD_SOURCE_LABELS,
} from "@/lib/marketing/constants";
import { getMarketingAutomationSettings } from "@/lib/marketing/config";
import * as Leads from "@/server/marketing/leads";
import * as Consent from "@/server/marketing/consent";
import * as Templates from "@/server/marketing/templates";
import * as Campaigns from "@/server/marketing/campaigns";
import * as Queue from "@/server/marketing/queue";
import * as Opportunities from "@/server/marketing/opportunities";
import * as Analytics from "@/server/marketing/analytics";
import * as Providers from "@/server/marketing/providers";

function requireAdmin(user: SafeUser) {
  if (!["ADMIN", "SUPER_ADMIN"].includes(user.role)) {
    throw forbidden("بخش بازاریابی فقط برای مدیران سامانه مجاز است");
  }
}

function requireSuperAdmin(user: SafeUser) {
  if (user.role !== "SUPER_ADMIN") {
    throw forbidden("این عملیات فقط برای «مدیر ارشد» سامانه مجاز است");
  }
}

// ── Overview & analytics ──────────────────────────────────────

export async function getOverview(user: SafeUser, days = 14) {
  requireAdmin(user);
  const [analytics, providers] = await Promise.all([
    Analytics.getOverview(days),
    Providers.providersHealth(false),
  ]);
  const settings = await getMarketingAutomationSettings();
  return {
    ...analytics,
    providers: providers.map((p) => ({ ...p, realSendEnabled: settings.realSendEnabled })),
    automation: settings,
    labels: { status: LEAD_STATUS_LABELS, source: LEAD_SOURCE_LABELS },
  };
}

// ── Leads ─────────────────────────────────────────────────────

export async function listLeads(user: SafeUser, search: Leads.LeadSearch) {
  requireAdmin(user);
  return Leads.listLeads(search);
}

export async function leadDetail(user: SafeUser, id: string) {
  requireAdmin(user);
  return Leads.leadDetail(id);
}

export async function createLead(user: SafeUser, input: Leads.UpsertLeadInput, ip?: string | null) {
  requireAdmin(user);
  return Leads.createLeadByAdmin(user, input, { ip });
}

export async function updateLead(user: SafeUser, id: string, patch: Record<string, unknown>) {
  requireAdmin(user);
  return Leads.updateLeadByAdmin(user, id, {
    fullName: patch.fullName as string | null | undefined,
    city: patch.city as string | null | undefined,
    province: patch.province as string | null | undefined,
    propertyType: patch.propertyType as string | null | undefined,
    propertyLocation: patch.propertyLocation as string | null | undefined,
    listingUrl: patch.listingUrl as string | null | undefined,
    category: patch.category as string | null | undefined,
    adminNotes: patch.adminNotes as string | null | undefined,
    status: patch.status as string | undefined,
  });
}

export async function importLeads(user: SafeUser, csv: string, markConsentRequired?: boolean) {
  requireAdmin(user);
  return Leads.importLeadsCsv(user, csv, { markConsentRequired });
}

export async function exportLeads(user: SafeUser, search: Leads.LeadSearch, includeFullPhones: boolean) {
  requireAdmin(user);
  if (includeFullPhones) requireSuperAdmin(user);
  return Leads.exportLeadsCsv(user, search, includeFullPhones);
}

// ── Consent & suppression ─────────────────────────────────────

export async function grantConsent(user: SafeUser, leadId: string, evidence?: string) {
  requireAdmin(user);
  const { grantConsent: grant } = Consent;
  return grant({
    leadId,
    source: "MANUAL_ADMIN",
    actor: user,
    evidence: evidence ? { documentedAs: evidence.slice(0, 300) } : undefined,
  });
}

export async function revokeConsent(user: SafeUser, leadId: string, detail?: string) {
  requireAdmin(user);
  const { revokeConsent: revoke } = Consent;
  return revoke({
    leadId,
    source: "UNSUBSCRIBE_LINK",
    reason: "ADMIN",
    actor: user,
    detail: detail ? { adminNote: detail.slice(0, 300) } : undefined,
  });
}

export async function listConsents(user: SafeUser, leadId?: string, page = 1) {
  requireAdmin(user);
  if (leadId) return Consent.consentHistory(leadId);
  return Consent.listSuppressions(page);
}

export async function listSuppressions(user: SafeUser, page = 1) {
  requireAdmin(user);
  return Consent.listSuppressions(page);
}

export async function removeSuppression(user: SafeUser, id: string) {
  // Lifting a suppression is sensitive: SUPER_ADMIN only, audited. A valid
  // consent row must exist for the underlying lead.
  requireSuperAdmin(user);
  const row = await db.messageSuppression.findUnique({ where: { id } });
  if (!row) throw notFound("موردی یافت نشد");
  if (row.leadId) {
    const lead = await db.marketingLead.findUnique({ where: { id: row.leadId } });
    if (!lead || lead.consentStatus !== "GRANTED") {
      throw forbidden("حذف انسداد فقط با رضایت معتبر ثبت‌شده مجاز است");
    }
  }
  const deleted = await db.messageSuppression.delete({ where: { id } });
  return { ok: true, phoneMasked: row.phoneE164.slice(0, 7) + "***" , deleted: !!deleted };
}

// ── Templates ─────────────────────────────────────────────────

export async function listTemplates(user: SafeUser) {
  requireAdmin(user);
  return Templates.listTemplates();
}

export async function saveTemplate(user: SafeUser, input: { id?: string; key?: string; name: string; body: string; unsubscribeFooter?: string; enabled?: boolean }) {
  requireAdmin(user);
  return Templates.saveTemplate(user, input);
}

export async function toggleTemplate(user: SafeUser, id: string, enabled: boolean) {
  requireAdmin(user);
  return Templates.toggleTemplate(user, id, enabled);
}

// ── Campaigns ─────────────────────────────────────────────────

export async function listCampaigns(user: SafeUser) {
  requireAdmin(user);
  return Campaigns.listCampaigns();
}

export async function createCampaign(user: SafeUser, input: Parameters<typeof Campaigns.createCampaign>[1]) {
  requireAdmin(user);
  return Campaigns.createCampaign(user, input);
}

export async function previewEligibility(user: SafeUser, campaignId: string) {
  requireAdmin(user);
  return Campaigns.previewEligibility(campaignId);
}

export async function resolveRecipients(user: SafeUser, campaignId: string) {
  requireAdmin(user);
  return Campaigns.resolveRecipients(user, campaignId);
}

export async function buildQueue(user: SafeUser, campaignId: string) {
  requireAdmin(user);
  return Campaigns.buildQueue(user, campaignId);
}

export async function approveCampaign(user: SafeUser, campaignId: string) {
  requireSuperAdmin(user);
  return Campaigns.approveCampaign(user, campaignId);
}

export async function pauseCampaign(user: SafeUser, campaignId: string) {
  requireAdmin(user);
  return Campaigns.pauseCampaign(user, campaignId);
}

export async function resumeCampaign(user: SafeUser, campaignId: string) {
  requireSuperAdmin(user);
  return Campaigns.resumeCampaign(user, campaignId);
}

export async function cancelCampaign(user: SafeUser, campaignId: string) {
  requireAdmin(user);
  return Campaigns.cancelCampaign(user, campaignId);
}

export async function campaignReport(user: SafeUser, campaignId: string, page = 1) {
  requireAdmin(user);
  return Campaigns.campaignReport(campaignId, page);
}

// ── Queue ops (manual tick, admin-only) ───────────────────────

export async function runQueueTick(user: SafeUser) {
  requireSuperAdmin(user);
  const result = await Queue.processQueue(new Date());
  return result;
}

// ── Automation settings ───────────────────────────────────────

export async function getAutomationSettings(user: SafeUser) {
  requireAdmin(user);
  return getMarketingAutomationSettings();
}

export async function updateAutomationSettings(user: SafeUser, values: Record<string, string>) {
  requireSuperAdmin(user);
  const allowed: Array<{ key: string; field: keyof typeof MARKETING_SETTING_DEFAULTS; validate?: (v: string) => boolean }> = [
    { key: MARKETING_SETTING_KEYS.queueEnabled, field: "queueEnabled", validate: (v) => v === "true" || v === "false" },
    { key: MARKETING_SETTING_KEYS.realSendEnabled, field: "realSendEnabled", validate: (v) => v === "true" || v === "false" },
    { key: MARKETING_SETTING_KEYS.ratePerMinute, field: "ratePerMinute", validate: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 120 },
    { key: MARKETING_SETTING_KEYS.maxAttempts, field: "maxAttempts", validate: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 5 },
    { key: MARKETING_SETTING_KEYS.quietStartHour, field: "quietStartHour", validate: (v) => /^\d+$/.test(v) && +v >= 0 && +v <= 23 },
    { key: MARKETING_SETTING_KEYS.quietEndHour, field: "quietEndHour", validate: (v) => /^\d+$/.test(v) && +v >= 0 && +v <= 23 },
    { key: MARKETING_SETTING_KEYS.frequencyCapPerDay, field: "frequencyCapPerDay", validate: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 10 },
  ];
  const applied: string[] = [];
  for (const spec of allowed) {
    const raw = values[spec.field];
    if (raw === undefined) continue;
    if (spec.validate && !spec.validate(String(raw))) continue;
    await setSetting(spec.key, String(raw));
    applied.push(spec.field);
  }
  return { applied, settings: await getMarketingAutomationSettings() };
}

// ── Opportunities (Divar monitor) ─────────────────────────────

export async function listOpportunities(user: SafeUser, opts: { status?: string; category?: string; q?: string; page?: number }) {
  requireAdmin(user);
  return Opportunities.listOpportunities(opts);
}

export async function addOpportunity(user: SafeUser, input: Parameters<typeof Opportunities.addOpportunity>[1]) {
  requireAdmin(user);
  return Opportunities.addOpportunity(user, input);
}

export async function reviewOpportunity(user: SafeUser, id: string, action: string, notes?: string) {
  requireAdmin(user);
  const allowed = ["REVIEWED", "REJECTED", "IRRELEVANT", "CONTACTED_WITH_CONSENT"] as const;
  if (!allowed.includes(action as typeof allowed[number])) throw forbidden("عملیات نامعتبر است");
  return Opportunities.reviewOpportunity(user, id, action as typeof allowed[number], notes);
}

export async function promoteOpportunity(user: SafeUser, opportunityId: string, leadId: string) {
  requireAdmin(user);
  return Opportunities.promoteOpportunityToLead(user, opportunityId, leadId);
}

export async function opportunitySourceStatus(user: SafeUser) {
  requireAdmin(user);
  return Opportunities.authorizedSourceStatus();
}

// ── Providers ─────────────────────────────────────────────────

export async function providersHealth(user: SafeUser) {
  requireAdmin(user);
  const settings = await getMarketingAutomationSettings();
  const health = await Providers.providersHealth(settings.realSendEnabled);
  // No secrets: only channel/provider/configured flags + hint strings.
  return health.map(({ channel, provider, configured, label, hint }) => ({
    channel, provider, configured, label, hint,
  }));
}

// ── Audit logs (marketing-namespaced slice of the global audit) ──

export async function listAuditLogs(user: SafeUser, page = 1, q?: string) {
  requireAdmin(user);
  const take = 50;
  const where: Record<string, unknown> = {
    action: { contains: "marketing." },
  };
  if (q?.trim()) {
    where.OR = [{ action: { contains: q.trim() } }, { entityId: { contains: q.trim() } }];
  }
  const [items, total] = await Promise.all([
    db.auditLog.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (Math.max(1, page) - 1) * take, take,
    }),
    db.auditLog.count({ where }),
  ]);
  return { items, total, page: Math.max(1, page), pageSize: take };
}
