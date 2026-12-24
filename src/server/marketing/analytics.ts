/**
 * Marketing analytics — REAL database aggregates only. No fabricated stats:
 * every number comes from a Prisma query; charts are fed from these rows.
 *
 * Separation of concerns: internal queue status (QUEUED/SENT internal) is
 * reported separately from provider-confirmed delivery (deliveredAt /
 * providerStatus), so queued is never counted as delivered.
 */

import { db } from "@/lib/db";

export type Overview = {
  leads: {
    total: number;
    byStatus: Record<string, number>;
    bySource: Record<string, number>;
    consentGranted: number;
    consentRevoked: number;
    suppressed: number;
    converted: number;
  };
  campaigns: { active: number; total: number };
  messages: {
    queued: number;
    sentInternal: number;
    failed: number;
    skipped: number;
    providerConfirmedDelivered: number;
    replied: number;
  };
  conversionRate: number; // converted / total leads (0 when no leads)
  daily: Array<{ day: string; leads: number; sent: number; delivered: number }>;
};

export async function getOverview(days = 14): Promise<Overview> {
  const dayCount = Math.min(60, Math.max(7, days));

  const [
    totalLeads,
    byStatusRaw,
    bySourceRaw,
    consentGranted,
    consentRevoked,
    suppressed,
    activeCampaigns,
    totalCampaigns,
    queued,
    sentInternal,
    failed,
    skipped,
    delivered,
    replied,
    leadDaily,
    msgDaily,
  ] = await Promise.all([
    db.marketingLead.count(),
    db.marketingLead.groupBy({ by: ["status"], _count: { _all: true } }),
    db.marketingLead.groupBy({ by: ["source"], _count: { _all: true } }),
    db.marketingLead.count({ where: { consentStatus: "GRANTED" } }),
    db.marketingLead.count({ where: { consentStatus: "REVOKED" } }),
    db.messageSuppression.count(),
    db.marketingCampaign.count({ where: { status: { in: ["SCHEDULED", "RUNNING"] } } }),
    db.marketingCampaign.count(),
    db.outboundMessage.count({ where: { status: "QUEUED" } }),
    db.outboundMessage.count({ where: { status: "SENT" } }),
    db.outboundMessage.count({ where: { status: "FAILED" } }),
    db.outboundMessage.count({ where: { status: "SKIPPED" } }),
    db.outboundMessage.count({ where: { deliveredAt: { not: null } } }),
    db.outboundMessage.count({ where: { repliedAt: { not: null } } }),
    db.$queryRaw<Array<{ day: string; leads: bigint }>>`
      SELECT DATE(createdAt, '+03:30') AS day, COUNT(*) AS leads
      FROM MarketingLead
      WHERE createdAt >= DATE('now', ${"-" + dayCount + " days"})
      GROUP BY day ORDER BY day ASC`,
    db.$queryRaw<Array<{ day: string; sent: bigint; delivered: bigint }>>`
      SELECT DATE(createdAt, '+03:30') AS day,
             SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END) AS sent,
             SUM(CASE WHEN deliveredAt IS NOT NULL THEN 1 ELSE 0 END) AS delivered
      FROM OutboundMessage
      WHERE createdAt >= DATE('now', ${"-" + dayCount + " days"})
      GROUP BY day ORDER BY day ASC`,
  ]);

  const byStatus: Record<string, number> = {};
  for (const row of byStatusRaw) byStatus[row.status] = row._count._all;
  const bySource: Record<string, number> = {};
  for (const row of bySourceRaw) bySource[row.source] = row._count._all;

  const sentMap = new Map(msgDaily.map((r) => [r.day, r]));
  const daily = leadDaily.map((r) => {
    const m = sentMap.get(r.day);
    return {
      day: r.day,
      leads: Number(r.leads),
      sent: Number(m?.sent ?? 0),
      delivered: Number(m?.delivered ?? 0),
    };
  });
  // merge days that have messages but no leads
  for (const r of msgDaily) {
    if (!daily.some((d) => d.day === r.day)) {
      daily.push({ day: r.day, leads: 0, sent: Number(r.sent), delivered: Number(r.delivered) });
    }
  }
  daily.sort((a, b) => (a.day < b.day ? -1 : 1));

  const converted = byStatus["CONVERTED"] ?? 0;
  return {
    leads: {
      total: totalLeads,
      byStatus,
      bySource,
      consentGranted,
      consentRevoked,
      suppressed,
      converted,
    },
    campaigns: { active: activeCampaigns, total: totalCampaigns },
    messages: {
      queued,
      sentInternal,
      failed,
      skipped,
      providerConfirmedDelivered: delivered,
      replied,
    },
    conversionRate: totalLeads > 0 ? Math.round((converted / totalLeads) * 1000) / 10 : 0,
    daily,
  };
}
