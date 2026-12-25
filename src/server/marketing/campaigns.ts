/**
 * Campaign service — creation, audience preview with eligibility resolution,
 * scheduling, explicit admin approval gate, pause/cancel, delivery reports.
 *
 * THE CENTRAL SAFETY RULE: recipients are resolved to CampaignRecipient rows
 * BEFORE anything is queued. A lead is ELIGIBLE only when ALL hold:
 *   1. consentStatus=GRANTED (newest consent row) and no revocation after it
 *   2. not on MessageSuppression (channel-scoped or global)
 *   3. not BLOCKED / UNSUBSCRIBED
 *   4. frequency cap per day not exceeded (configurable, default 1)
 *   5. not already messaged by this campaign (UNIQUE dedupeKey)
 * Anything failing → EXCLUDED with a machine-readable reason. The queue
 * processor re-verifies 1–3 immediately before every single send.
 */

import { db } from "@/lib/db";
import {
  isMessageChannel, isLeadStatus, isLeadSource,
} from "@/lib/marketing/constants";
import { getMarketingAutomationSettings } from "@/lib/marketing/config";
import { maskPhone } from "@/lib/marketing/phone";
import { audit } from "@/server/audit";
import { badRequest, notFound } from "@/server/http";
import type { SafeUser } from "@/server/session";

export type AudienceFilter = {
  status?: string;     // QUALIFIED|CONTACT_APPROVED|... default: QUALIFIED only
  city?: string;
  source?: string;
  category?: string;
  consentOnly?: boolean; // default true — can NOT be disabled
};

const MAX_AUDIENCE = 10_000;

function normalizeFilter(raw: Record<string, unknown> | string | undefined): AudienceFilter {
  const f: Record<string, unknown> =
    typeof raw === "string" ? safeJson(raw) : raw ?? {};
  const out: AudienceFilter = { consentOnly: true };
  if (typeof f.status === "string" && isLeadStatus(f.status)) out.status = f.status;
  if (typeof f.city === "string" && f.city.trim()) out.city = f.city.slice(0, 80);
  if (typeof f.source === "string" && isLeadSource(f.source)) out.source = f.source;
  if (typeof f.category === "string" && f.category.trim()) out.category = f.category.slice(0, 80);
  // consentOnly=false is structurally ignored — consent is mandatory.
  return out;
}

function safeJson(raw: string | undefined): Record<string, unknown> {
  try {
    const v = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" ? v as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function audienceWhere(f: AudienceFilter, cityOverride?: string): Record<string, unknown> {
  const where: Record<string, unknown> = {
    consentStatus: "GRANTED",
    // Marketing-addressable lanes only — never NEW/PENDING/CONSENT_REQUIRED/
    // MESSAGE_QUEUED/UNSUBSCRIBED/BLOCKED. Already-messaged and responded
    // leads stay addressable for follow-up campaigns (frequency-cap applies).
    status: { in: ["QUALIFIED", "CONTACT_APPROVED", "MESSAGE_SENT", "RESPONDED"] },
  };
  if (f.status && isLeadStatus(f.status) &&
      ["QUALIFIED", "CONTACT_APPROVED", "MESSAGE_SENT", "RESPONDED"].includes(f.status)) {
    where.status = f.status;
  }
  const city = cityOverride ?? f.city;
  if (city) where.city = { contains: city };
  if (f.source && isLeadSource(f.source)) where.source = f.source;
  if (f.category) where.category = { contains: f.category };
  return where;
}

// ── Campaign CRUD ─────────────────────────────────────────────

export async function createCampaign(
  actor: SafeUser,
  input: {
    name: string;
    templateId: string;
    channels?: string[];
    audienceFilter?: Record<string, unknown> | string;
    scheduledAt?: string | null;
    ratePerMinute?: number;
    frequencyCapPerDay?: number;
    quietHoursEnabled?: boolean;
  }
) {
  if (!input.name?.trim()) throw badRequest("نام کمپین الزامی است");
  const template = await db.marketingTemplate.findUnique({ where: { id: input.templateId } });
  if (!template || !template.enabled) throw badRequest("قالب یافت نشد یا غیرفعال است");

  const channels = (input.channels ?? ["SMS"]).filter(isMessageChannel);
  if (channels.length === 0) throw badRequest("حداقل یک کانال معتبر لازم است");

  const settings = await getMarketingAutomationSettings();
  const filter = normalizeFilter(input.audienceFilter);

  const campaign = await db.marketingCampaign.create({
    data: {
      name: input.name.slice(0, 140),
      templateId: template.id,
      channels: JSON.stringify(channels),
      audienceFilter: JSON.stringify(filter),
      scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
      status: input.scheduledAt ? "SCHEDULED" : "DRAFT",
      ratePerMinute: Math.min(120, Math.max(1, Number(input.ratePerMinute) || settings.ratePerMinute)),
      frequencyCapPerDay: Math.min(10, Math.max(1, Number(input.frequencyCapPerDay) || settings.frequencyCapPerDay)),
      quietHoursEnabled: input.quietHoursEnabled ?? true,
      createdById: actor.id,
    },
  });
  await audit({
    actorId: actor.id,
    action: "marketing.campaign.created",
    entity: "marketing_campaign",
    entityId: campaign.id,
    meta: { name: campaign.name, channels },
  });
  return campaign;
}

export async function listCampaigns() {
  const rows = await db.marketingCampaign.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { template: { select: { name: true, key: true } } },
  });
  return rows.map((c) => ({
    id: c.id, name: c.name, status: c.status,
    template: { id: c.templateId, name: c.template.name, key: c.template.key },
    channels: safeJsonArray(c.channels),
    audienceFilter: safeJson(c.audienceFilter),
    scheduledAt: c.scheduledAt?.toISOString() ?? null,
    approvedAt: c.approvedAt?.toISOString() ?? null,
    approved: !!c.approvedById,
    eligibleCount: c.eligibleCount, excludedCount: c.excludedCount,
    queuedCount: c.queuedCount, sentCount: c.sentCount,
    failedCount: c.failedCount, skippedCount: c.skippedCount,
    repliedCount: c.repliedCount,
    createdAt: c.createdAt.toISOString(),
  }));
}

function safeJsonArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

// ── Eligibility preview & queue build ─────────────────────────

export type EligibilitySummary = {
  audienceSize: number;
  eligible: number;
  excluded: Record<string, number>;
  sampleEligible: Array<{ id: string; phoneMasked: string; fullName: string | null; city: string | null }>;
};

/**
 * Dry-run eligibility resolution — counts, exclusion breakdown and a masked
 * sample. Used for the campaign "Review eligible recipients" step.
 */
export async function previewEligibility(campaignId: string): Promise<EligibilitySummary> {
  const campaign = await db.marketingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw notFound("کمپین یافت نشد");
  const filter = normalizeFilter(campaign.audienceFilter);
  const where = audienceWhere(filter);

  const leads = await db.marketingLead.findMany({
    where,
    select: { id: true, phoneE164: true, fullName: true, city: true },
    take: MAX_AUDIENCE,
  });

  const excluded: Record<string, number> = {};
  const eligibleIds: string[] = [];

  for (const lead of leads) {
    const reason = await exclusionReason(lead.id, lead.phoneE164, campaign.frequencyCapPerDay);
    if (reason) {
      excluded[reason] = (excluded[reason] ?? 0) + 1;
    } else {
      eligibleIds.push(lead.id);
    }
  }

  // Already-present recipients (from a previous preview/queue build) keep
  // their resolved state; dedupeKey uniqueness protects idempotency.
  const existing = await db.campaignRecipient.findMany({
    where: { campaignId, status: { in: ["ELIGIBLE", "QUEUED", "SENT"] } },
    select: { leadId: true },
  });
  const existingSet = new Set(existing.map((r) => r.leadId));
  for (const id of existingSet) if (!eligibleIds.includes(id)) eligibleIds.push(id);

  const sample = await db.marketingLead.findMany({
    where: { id: { in: eligibleIds.slice(0, 20) } },
    select: { id: true, phoneE164: true, fullName: true, city: true },
  });

  return {
    audienceSize: leads.length,
    eligible: eligibleIds.length,
    excluded,
    sampleEligible: sample.map((l) => ({
      id: l.id, phoneMasked: maskPhone(l.phoneE164), fullName: l.fullName, city: l.city,
    })),
  };
}

/** Returns an exclusion reason, or null when the lead is eligible. */
async function exclusionReason(
  leadId: string,
  phoneE164: string,
  frequencyCapPerDay: number
): Promise<string | null> {
  const lead = await db.marketingLead.findUnique({
    where: { id: leadId },
    select: { consentStatus: true, status: true },
  });
  if (!lead) return "NOT_FOUND";
  if (lead.status === "BLOCKED") return "BLOCKED";
  if (lead.status === "UNSUBSCRIBED") return "UNSUBSCRIBED";
  if (lead.consentStatus !== "GRANTED") return "NO_CONSENT";

  const suppressed = await db.messageSuppression.findUnique({ where: { phoneE164 } });
  if (suppressed) return "SUPPRESSED";

  // Frequency cap: messages SENT (provider-confirmed) in Tehran-day window.
  const startOfDay = tehranDayStart();
  const sentToday = await db.outboundMessage.count({
    where: { leadId, sentAt: { gte: startOfDay }, status: { in: ["SENT", "SENDING"] } },
  });
  if (sentToday >= frequencyCapPerDay) return "FREQUENCY_CAP";
  return null;
}

function tehranDayStart(now = new Date()): Date {
  // Tehran day (UTC+3:30) start expressed as UTC instant.
  const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(now);
  return new Date(`${dayKey}T00:00:00+03:30`);
}

/**
 * Resolves recipients into CampaignRecipient rows (idempotent — UNIQUE
 * dedupeKey per campaign+lead) and updates campaign counters.
 * Does NOT queue messages and does NOT send; approval still required.
 */
export async function resolveRecipients(actor: SafeUser, campaignId: string) {
  const campaign = await db.marketingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw notFound("کمپین یافت نشد");
  if (!["DRAFT", "SCHEDULED", "PAUSED"].includes(campaign.status)) {
    throw badRequest("این کمپین در وضعیت فعلی قابل تغییر نیست");
  }

  const filter = normalizeFilter(campaign.audienceFilter);
  const leads = await db.marketingLead.findMany({
    where: audienceWhere(filter),
    select: { id: true, phoneE164: true },
    take: MAX_AUDIENCE,
  });

  // Terminal snapshot rows (QUEUED/SENT/FAILED/SKIPPED) are already
  // dispatched history — re-resolving must never rewrite or demote them.
  const terminal = await db.campaignRecipient.findMany({
    where: { campaignId, status: { in: ["QUEUED", "SENT", "FAILED", "SKIPPED"] } },
    select: { leadId: true },
  });
  const terminalLeadIds = new Set(terminal.map((r) => r.leadId));

  let eligible = 0;
  let excluded = 0;
  for (const lead of leads) {
    if (terminalLeadIds.has(lead.id)) continue;
    const dedupeKey = `mc:${campaignId}:${lead.id}`;
    const reason = await exclusionReason(lead.id, lead.phoneE164, campaign.frequencyCapPerDay);
    if (reason) {
      excluded++;
      await db.campaignRecipient.upsert({
        where: { dedupeKey },
        create: { campaignId, leadId: lead.id, status: "EXCLUDED", excludeReason: reason, dedupeKey },
        update: { status: "EXCLUDED", excludeReason: reason },
      });
    } else {
      eligible++;
      await db.campaignRecipient.upsert({
        where: { dedupeKey },
        create: { campaignId, leadId: lead.id, status: "ELIGIBLE", dedupeKey },
        update: { status: "ELIGIBLE", excludeReason: null },
      });
    }
  }

  await db.marketingCampaign.update({
    where: { id: campaignId },
    data: { eligibleCount: eligible, excludedCount: excluded },
  });
  await audit({
    actorId: actor.id,
    action: "marketing.campaign.recipients_resolved",
    entity: "marketing_campaign",
    entityId: campaignId,
    meta: { eligible, excluded },
  });
  return { eligible, excluded };
}

/**
 * Builds the OutboundMessage queue from ELIGIBLE recipients. This is the
 * transition into MESSAGE_QUEUED. Still requires explicit approval before
 * the processor will actually dispatch anything.
 */
export async function buildQueue(actor: SafeUser, campaignId: string) {
  const campaign = await db.marketingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw notFound("کمپین یافت نشد");

  const recipients = await db.campaignRecipient.findMany({
    where: { campaignId, status: { in: ["ELIGIBLE", "QUEUED"] } },
    include: { lead: { select: { id: true, phoneE164: true, status: true } } },
  });

  const channels = safeJsonArray(campaign.channels);
  const template = await db.marketingTemplate.findUnique({ where: { id: campaign.templateId } });
  if (!template) throw badRequest("قالب کمپین یافت نشد");

  let queued = 0;
  for (const rec of recipients) {
    if (rec.lead.status === "BLOCKED" || rec.lead.status === "UNSUBSCRIBED") {
      await db.campaignRecipient.update({
        where: { id: rec.id },
        data: { status: "EXCLUDED", excludeReason: rec.lead.status === "BLOCKED" ? "BLOCKED" : "UNSUBSCRIBED" },
      });
      continue;
    }
    // Primary channel per recipient: first configured channel for now;
    // per-lead channel preference is a documented future extension.
    const channel = channels[0] ?? "SMS";
    const dedupeKey = `om:${campaignId}:${rec.leadId}`;
    const exists = await db.outboundMessage.findUnique({ where: { dedupeKey }, select: { id: true } });
    if (exists) continue; // idempotent re-run

    await db.outboundMessage.create({
      data: {
        campaignId,
        recipientId: rec.id,
        leadId: rec.leadId,
        channel,
        provider: "UNCONFIGURED",
        toMask: maskPhone(rec.lead.phoneE164),
        bodySnapshot: "", // rendered at send time (fresh consent-checked data)
        templateId: template.id,
        status: "QUEUED",
        nextAttemptAt: new Date(),
        dedupeKey,
      },
    });
    await db.campaignRecipient.update({ where: { id: rec.id }, data: { status: "QUEUED", queuedAt: new Date() } });
    await db.marketingLead.update({
      where: { id: rec.leadId },
      data: { status: "MESSAGE_QUEUED", lastInteractionAt: new Date() },
    });
    await db.leadHistoryEvent.create({
      data: { leadId: rec.leadId, type: "MESSAGE_QUEUED", detail: JSON.stringify({ campaignId }), actorId: actor.id },
    });
    queued++;
  }

  await db.marketingCampaign.update({
    where: { id: campaignId },
    data: { queuedCount: { increment: queued } },
  });
  await audit({
    actorId: actor.id,
    action: "marketing.campaign.queue_built",
    entity: "marketing_campaign",
    entityId: campaignId,
    meta: { queued },
  });
  return { queued };
}

// ── Lifecycle: schedule / approve / pause / cancel ────────────

export async function approveCampaign(actor: SafeUser, campaignId: string) {
  const campaign = await db.marketingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw notFound("کمپین یافت نشد");
  if (campaign.approvedById) throw badRequest("این کمپین قبلاً تأیید شده است");
  if (!["DRAFT", "SCHEDULED"].includes(campaign.status)) throw badRequest("وضعیت کمپین اجازه تأیید نمی‌دهد");

  const queued = await db.outboundMessage.count({ where: { campaignId, status: "QUEUED" } });
  if (queued === 0) throw badRequest("هیچ پیامی در صف نیست؛ ابتدا گیرندگان و صف را بسازید");

  const updated = await db.marketingCampaign.update({
    where: { id: campaignId },
    data: {
      approvedById: actor.id,
      approvedAt: new Date(),
      status: campaign.scheduledAt && campaign.scheduledAt > new Date() ? "SCHEDULED" : "RUNNING",
    },
  });
  await audit({
    actorId: actor.id,
    action: "marketing.campaign.approved",
    entity: "marketing_campaign",
    entityId: campaignId,
    meta: { queued, realSendGate: "admin-explicit" },
  });
  return updated;
}

export async function pauseCampaign(actor: SafeUser, campaignId: string) {
  const updated = await db.marketingCampaign.update({
    where: { id: campaignId },
    data: { status: "PAUSED" },
  });
  await audit({ actorId: actor.id, action: "marketing.campaign.paused", entity: "marketing_campaign", entityId: campaignId });
  return updated;
}

export async function resumeCampaign(actor: SafeUser, campaignId: string) {
  const campaign = await db.marketingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw notFound("کمپین یافت نشد");
  if (!campaign.approvedById) throw badRequest("کمپین تأییدنشده قابل ادامه نیست");
  const updated = await db.marketingCampaign.update({ where: { id: campaignId }, data: { status: "RUNNING" } });
  await audit({ actorId: actor.id, action: "marketing.campaign.resumed", entity: "marketing_campaign", entityId: campaignId });
  return updated;
}

export async function cancelCampaign(actor: SafeUser, campaignId: string) {
  const campaign = await db.marketingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw notFound("کمپین یافت نشد");
  if (["COMPLETED", "CANCELLED"].includes(campaign.status)) throw badRequest("کمپین قابل لغو نیست");

  // Cancel every still-pending message (never touch SENT/FAILED history).
  const cancelled = await db.outboundMessage.updateMany({
    where: { campaignId, status: { in: ["QUEUED", "SENDING"] } },
    data: { status: "CANCELLED" },
  });
  await db.campaignRecipient.updateMany({
    where: { campaignId, status: "QUEUED" },
    data: { status: "SKIPPED", excludeReason: "CAMPAIGN_CANCELLED" },
  });
  const updated = await db.marketingCampaign.update({
    where: { id: campaignId },
    data: { status: "CANCELLED", skippedCount: { increment: cancelled.count } },
  });
  await audit({ actorId: actor.id, action: "marketing.campaign.cancelled", entity: "marketing_campaign", entityId: campaignId, meta: { cancelled: cancelled.count } });
  return updated;
}

// ── Delivery report ───────────────────────────────────────────

export async function campaignReport(campaignId: string, page = 1, pageSize = 50) {
  const take = Math.min(100, Math.max(5, pageSize));
  const [campaign, messages, agg] = await Promise.all([
    db.marketingCampaign.findUnique({ where: { id: campaignId } }),
    db.outboundMessage.findMany({
      where: { campaignId },
      orderBy: { createdAt: "desc" },
      skip: (Math.max(1, page) - 1) * take,
      take,
      select: {
        id: true, channel: true, provider: true, status: true, toMask: true,
        attempts: true, lastError: true, providerMessageId: true, providerStatus: true,
        sentAt: true, deliveredAt: true, repliedAt: true, createdAt: true,
      },
    }),
    db.outboundMessage.groupBy({ by: ["status"], where: { campaignId }, _count: { _all: true } }),
  ]);
  if (!campaign) throw notFound("کمپین یافت نشد");

  const counts: Record<string, number> = {};
  for (const row of agg) counts[row.status] = row._count._all;

  return {
    campaign: {
      id: campaign.id, name: campaign.name, status: campaign.status,
      channels: safeJsonArray(campaign.channels),
      approved: !!campaign.approvedById,
      eligibleCount: campaign.eligibleCount, excludedCount: campaign.excludedCount,
      queuedCount: campaign.queuedCount, sentCount: campaign.sentCount,
      failedCount: campaign.failedCount, skippedCount: campaign.skippedCount,
      repliedCount: campaign.repliedCount,
    },
    // Queued is NEVER counted as delivered — provider events only.
    delivery: {
      internalStatuses: counts,
      providerConfirmedDelivered: await db.outboundMessage.count({ where: { campaignId, deliveredAt: { not: null } } }),
      providerConfirmedFailed: await db.outboundMessage.count({ where: { campaignId, providerStatus: { contains: "FAILED" } } }),
    },
    messages,
    page: Math.max(1, page), pageSize: take,
  };
}

/** Campaign scheduler tick — due, approved campaigns enter the queue. */
export async function runSchedulerTick(): Promise<{ activated: number }> {
  const due = await db.marketingCampaign.findMany({
    where: { status: "SCHEDULED", approvedById: { not: null }, scheduledAt: { lte: new Date() } },
    select: { id: true },
    take: 10,
  });
  for (const c of due) {
    await db.marketingCampaign.update({ where: { id: c.id }, data: { status: "RUNNING" } });
  }
  return { activated: due.length };
}
