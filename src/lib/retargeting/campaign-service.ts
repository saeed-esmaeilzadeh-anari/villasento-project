import { db } from "@/lib/db";
import { badRequest } from "@/server/http";
import { notifyUser } from "./notification-service";
import { resolveAudienceUserIds, ensureBuiltinAudiences } from "./audience-service";
import { ensureDefaultTemplates } from "./template-service";

/**
 * Campaign service — admin-managed retargeting campaigns. Every channel
 * (push/Telegram/Bale/in-app) flows through the SAME notifyUser() gate chain;
 * there is no per-provider campaign logic. Scheduling uses the shared
 * self-managed Tehran-window scheduler (scheduler.ts).
 */

export type CampaignStatus = "DRAFT" | "SCHEDULED" | "RUNNING" | "COMPLETED" | "STOPPED" | "FAILED";

function shortCampaignId(): string {
  // Public, GA4-safe campaign id: cmp + 8 base36 chars.
  return "cmp" + Math.random().toString(36).slice(2, 10);
}

export async function adminListCampaigns() {
  return db.retargetingCampaign.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
}

export async function adminCreateCampaign(input: {
  name: string;
  audienceSlug: string;
  templateKey: string;
  channels?: string[];
  scheduledAt?: string | null;
  frequencyCapPerDay?: number;
  createdBy?: string;
}) {
  if (!input.name.trim()) throw badRequest("نام کمپین الزامی است");
  const audience = await db.retargetingAudience.findUnique({ where: { slug: input.audienceSlug } });
  if (!audience || audience.kind !== "first_party") throw badRequest("مخاطب معتبر نیست");
  const template = await db.retargetingTemplate.findUnique({ where: { key: input.templateKey } });
  if (!template) throw badRequest("قالب اعلان یافت نشد");
  const channels = (input.channels?.length ? input.channels : ["PUSH", "IN_APP"])
    .filter((c) => ["PUSH", "TELEGRAM", "BALE", "IN_APP"].includes(c));
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) throw badRequest("زمان‌بندی نامعتبر است");
  return db.retargetingCampaign.create({
    data: {
      name: input.name.trim().slice(0, 120),
      audienceSlug: audience.slug,
      templateKey: template.key,
      channels: JSON.stringify(channels),
      campaignIdShort: shortCampaignId(),
      status: scheduledAt ? "SCHEDULED" : "DRAFT",
      scheduledAt,
      frequencyCapPerDay: Math.min(10, Math.max(1, input.frequencyCapPerDay ?? 1)),
      createdBy: input.createdBy ?? null,
    },
  });
}

export async function adminScheduleCampaign(id: string, scheduledAt: string) {
  const date = new Date(scheduledAt);
  if (Number.isNaN(date.getTime())) throw badRequest("زمان‌بندی نامعتبر است");
  return db.retargetingCampaign.update({
    where: { id },
    data: { scheduledAt: date, status: "SCHEDULED", stopRequested: false },
  });
}

/** Stop immediately: marks STOPPED; in-flight batches check stopRequested. */
export async function adminStopCampaign(id: string) {
  const campaign = await db.retargetingCampaign.findUnique({ where: { id } });
  if (!campaign) throw badRequest("کمپین یافت نشد");
  return db.retargetingCampaign.update({
    where: { id },
    data: { status: "STOPPED", stopRequested: true, completedAt: campaign.completedAt },
  });
}

export async function adminDeleteCampaign(id: string) {
  const campaign = await db.retargetingCampaign.findUnique({ where: { id } });
  if (!campaign) throw badRequest("کمپین یافت نشد");
  if (campaign.status === "RUNNING") throw badRequest("کمپین در حال اجراست؛ ابتدا متوقفش کنید");
  await db.retargetingCampaign.delete({ where: { id } });
  return { ok: true };
}

/**
 * Run one campaign: resolve the audience ONCE, then fan out through
 * notifyUser (consent/prefs/dedupe/frequency enforced per user).
 * stopRequested is checked between users for an immediate stop.
 */
export async function runCampaign(campaignId: string): Promise<{ targets: number; sent: number; failed: number }> {
  const campaign = await db.retargetingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw badRequest("کمپین یافت نشد");
  if (["RUNNING"].includes(campaign.status)) return { targets: 0, sent: 0, failed: 0 };
  if (["COMPLETED", "STOPPED"].includes(campaign.status)) throw badRequest("این کمپین پایان یافته است");

  await ensureBuiltinAudiences().catch(() => {});
  await ensureDefaultTemplates().catch(() => {});

  const userIds = await resolveAudienceUserIds(campaign.audienceSlug);
  let channels: string[] = ["PUSH", "IN_APP"];
  try { channels = JSON.parse(campaign.channels) as string[]; } catch { /* keep default */ }

  await db.retargetingCampaign.update({
    where: { id: campaign.id },
    data: { status: "RUNNING", startedAt: campaign.startedAt ?? new Date() },
  });

  let sent = 0;
  let failed = 0;
  for (const userId of userIds) {
    const fresh = await db.retargetingCampaign.findUnique({
      where: { id: campaign.id }, select: { stopRequested: true },
    });
    if (fresh?.stopRequested) break;
    try {
      const result = await notifyUser({
        userId,
        eventKey: "campaign_generic",
        templateKey: campaign.templateKey,
        campaignId: campaign.id,
        campaignIdShort: campaign.campaignIdShort,
        channels: channels as Array<"PUSH" | "TELEGRAM" | "BALE" | "IN_APP">,
        dedupeWindow: "once",
      });
      if (Object.values(result.delivered).some(Boolean)) sent++;
      else failed++;
    } catch {
      failed++;
    }
  }

  const final = await db.retargetingCampaign.findUnique({
    where: { id: campaign.id }, select: { stopRequested: true },
  });
  await db.retargetingCampaign.update({
    where: { id: campaign.id },
    data: {
      status: final?.stopRequested ? "STOPPED" : "COMPLETED",
      completedAt: new Date(),
    },
  }).catch(() => {});
  return { targets: userIds.length, sent, failed };
}

/** Scheduler hook: run every SCHEDULED campaign that is due. */
export async function runDueCampaigns(): Promise<{ ran: string[]; results: Record<string, { targets: number; sent: number; failed: number }> }> {
  const due = await db.retargetingCampaign.findMany({
    where: { status: "SCHEDULED", scheduledAt: { lte: new Date() }, stopRequested: false },
    take: 5,
  });
  const results: Record<string, { targets: number; sent: number; failed: number }> = {};
  const ran: string[] = [];
  for (const campaign of due) {
    try {
      results[campaign.id] = await runCampaign(campaign.id);
      ran.push(campaign.id);
    } catch (e) {
      await db.retargetingCampaign.update({
        where: { id: campaign.id },
        data: { status: "FAILED", completedAt: new Date() },
      }).catch(() => {});
      console.error("[RETARGETING_CAMPAIGN_RUN]", campaign.id, e instanceof Error ? e.message : e);
    }
  }
  return { ran, results };
}
