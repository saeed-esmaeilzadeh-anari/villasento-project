/**
 * Outbound queue processor — the ONLY component that actually dispatches
 * messages, and the last line of consent defense.
 *
 * Per message, in order:
 *   1. Skip when queue/quiet-hours/frequency rules say so (Asia/Tehran).
 *   2. FINAL consent re-check (hasValidConsent — consent row + suppression +
 *      lead status). Anything less than a fresh GRANTED → SKIPPED, never sent.
 *   3. Render the body fresh from the template (never reuse stale snapshots).
 *   4. Dispatch through the provider layer (demo-safe; UNCONFIGURED → SKIPPED
 *      with an honest reason — the system never pretends a send happened).
 *   5. Record provider result; retryable failures get exponential backoff
 *      (nextAttemptAt = now + 2^attempts minutes), others FAIL permanently.
 *
 * Idempotency: OutboundMessage.dedupeKey is UNIQUE per (campaign, lead);
 * concurrent ticks cannot double-send. Campaign status must be RUNNING and
 * admin-approved; `realSendEnabled=false` forces demo simulation.
 */

import { db } from "@/lib/db";
import { getMarketingAutomationSettings, isQuietHour } from "@/lib/marketing/config";
import { renderTemplate, buildMessageBody, unsubscribeToken } from "@/lib/marketing/render";
import { hasValidConsent } from "./consent.ts";
import { dispatchMessage } from "./providers.ts";
import { audit } from "@/server/audit";

const BATCH_SIZE = 25;
const TICK_MIN_BUDGET_MS = 8_000;

export type QueueRunResult = {
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
  retried: number;
  quietHours: boolean;
  reason?: string;
};

export async function processQueue(now = new Date()): Promise<QueueRunResult> {
  const settings = await getMarketingAutomationSettings();
  const result: QueueRunResult = { processed: 0, sent: 0, failed: 0, skipped: 0, retried: 0, quietHours: false };

  if (!settings.queueEnabled) {
    result.reason = "QUEUE_DISABLED";
    return result;
  }

  const unsubscribeSecret = process.env.MARKETING_UNSUBSCRIBE_SECRET?.trim();
  if (!unsubscribeSecret || Buffer.byteLength(unsubscribeSecret, "utf8") < 32) {
    result.reason = "UNSUBSCRIBE_SECRET_NOT_CONFIGURED";
    return result;
  }

  if (isQuietHour(now, settings.quietStartHour, settings.quietEndHour)) {
    result.quietHours = true;
    result.reason = "QUIET_HOURS_TEHRAN";
    return result;
  }

  // Approved campaigns only. Explicit approval is the real-send gate.
  const activeCampaigns = await db.marketingCampaign.findMany({
    where: { status: "RUNNING", approvedById: { not: null } },
    select: { id: true, templateId: true, ratePerMinute: true },
    take: 5,
  });
  if (activeCampaigns.length === 0) {
    result.reason = "NO_ACTIVE_APPROVED_CAMPAIGN";
    return result;
  }

  const startedAt = Date.now();
  const perCampaignBudget = Math.max(1, Math.floor(BATCH_SIZE / activeCampaigns.length));

  for (const campaign of activeCampaigns) {
    if (Date.now() - startedAt > TICK_MIN_BUDGET_MS) break;

    const template = await db.marketingTemplate.findUnique({ where: { id: campaign.templateId } });
    if (!template || !template.enabled) continue;

    const due = await db.outboundMessage.findMany({
      where: {
        campaignId: campaign.id,
        status: "QUEUED",
        nextAttemptAt: { lte: now },
      },
      orderBy: { createdAt: "asc" },
      take: perCampaignBudget,
      include: { lead: { select: { id: true, phoneE164: true, fullName: true, city: true, propertyType: true } } },
    });

    // Rate limit: per-campaign, per-minute token bucket over recent SENT.
    const minuteAgo = new Date(now.getTime() - 60_000);
    let sentThisMinute = await db.outboundMessage.count({
      where: { campaignId: campaign.id, sentAt: { gte: minuteAgo } },
    });

    for (const msg of due) {
      if (sentThisMinute >= campaign.ratePerMinute) break;

      // (2) FINAL consent re-check — authoritative, fresh.
      const consentOk = await hasValidConsent(msg.leadId, msg.channel);
      if (!consentOk) {
        await db.outboundMessage.update({
          where: { id: msg.id },
          data: { status: "SKIPPED", lastError: "CONSENT_REVOKED_OR_SUPPRESSED" },
        });
        await db.campaignRecipient.updateMany({
          where: { id: msg.recipientId ?? "", campaignId: campaign.id },
          data: { status: "SKIPPED", excludeReason: "CONSENT_REVOKED_OR_SUPPRESSED" },
        });
        await db.marketingCampaign.update({
          where: { id: campaign.id },
          data: { skippedCount: { increment: 1 } },
        });
        result.skipped++;
        result.processed++;
        continue;
      }

      // (3) Render fresh (missing data → empty placeholders, no fabrication).
      const vars = {
        firstName: (msg.lead.fullName ?? "").split(" ")[0] ?? "",
        city: msg.lead.city ?? "",
        propertyType: msg.lead.propertyType ?? "",
        websiteUrl: "https://www.vilasento.ir",
        unsubscribeUrl: unsubscribeUrlFor(msg.lead.phoneE164),
      };
      const body = buildMessageBody(template.body, template.unsubscribeFooter, vars, msg.channel);

      // Claim the message atomically (SENDING) — prevents double dispatch
      // across concurrent ticks.
      const claimed = await db.outboundMessage.updateMany({
        where: { id: msg.id, status: "QUEUED" },
        data: { status: "SENDING", attempts: { increment: 1 } },
      });
      if (claimed.count === 0) continue;

      // (4) Dispatch.
      const res = await dispatchMessage({
        channel: msg.channel,
        phoneE164: msg.lead.phoneE164,
        message: body,
        realSendEnabled: settings.realSendEnabled,
      });
      sentThisMinute++;
      result.processed++;

      if (res.ok) {
        const isReal = res.provider !== "DEMO";
        await db.outboundMessage.update({
          where: { id: msg.id },
          data: {
            status: "SENT",
            provider: res.provider,
            providerMessageId: res.providerMessageId ?? null,
            providerStatus: res.providerStatus ?? null,
            sentAt: now,
            lastError: null,
            ...(isReal ? {} : { providerStatus: "DEMO_SIMULATION" }),
          },
        });
        await db.campaignRecipient.updateMany({
          where: { id: msg.recipientId ?? "", campaignId: campaign.id },
          data: { status: "SENT", sentAt: now },
        });
        await db.marketingCampaign.update({
          where: { id: campaign.id },
          data: { sentCount: { increment: 1 } },
        });
        await db.marketingLead.update({
          where: { id: msg.leadId },
          data: { status: "MESSAGE_SENT", lastInteractionAt: now },
        });
        await db.leadHistoryEvent.create({
          data: {
            leadId: msg.leadId,
            type: "MESSAGE_SENT",
            detail: JSON.stringify({ campaignId: campaign.id, provider: res.provider, demo: !isReal }),
          },
        });
        result.sent++;
      } else {
        const attempts = msg.attempts + 1; // matches the atomic increment
        const canRetry = res.retryable === true && attempts < msg.maxAttempts;
        if (res.error === "UNCONFIGURED") {
          // Honest status: provider missing → SKIP (never pretend sent).
          await db.outboundMessage.update({
            where: { id: msg.id },
            data: { status: "SKIPPED", provider: res.provider, lastError: "PROVIDER_UNCONFIGURED" },
          });
          await db.campaignRecipient.updateMany({
            where: { id: msg.recipientId ?? "", campaignId: campaign.id },
            data: { status: "SKIPPED", excludeReason: "PROVIDER_UNCONFIGURED" },
          });
          await db.marketingCampaign.update({
            where: { id: campaign.id },
            data: { skippedCount: { increment: 1 } },
          });
          result.skipped++;
        } else if (canRetry) {
          const backoffMs = Math.pow(2, attempts) * 30_000; // 1m, 2m, 4m…
          await db.outboundMessage.update({
            where: { id: msg.id },
            data: {
              status: "QUEUED",
              provider: res.provider,
              lastError: res.error?.slice(0, 500) ?? "ERROR",
              nextAttemptAt: new Date(now.getTime() + backoffMs),
            },
          });
          result.retried++;
        } else {
          await db.outboundMessage.update({
            where: { id: msg.id },
            data: {
              status: "FAILED",
              provider: res.provider,
              lastError: res.error?.slice(0, 500) ?? "ERROR",
            },
          });
          await db.campaignRecipient.updateMany({
            where: { id: msg.recipientId ?? "", campaignId: campaign.id },
            data: { status: "FAILED" },
          });
          await db.marketingCampaign.update({
            where: { id: campaign.id },
            data: { failedCount: { increment: 1 } },
          });
          await db.leadHistoryEvent.create({
            data: {
              leadId: msg.leadId,
              type: "MESSAGE_FAILED",
              detail: JSON.stringify({ campaignId: campaign.id, error: res.error?.slice(0, 200) }),
            },
          });
          result.failed++;
        }
      }
    }

    // Auto-complete when nothing is left pending.
    const remaining = await db.outboundMessage.count({
      where: { campaignId: campaign.id, status: { in: ["QUEUED", "SENDING"] } },
    });
    if (remaining === 0) {
      await db.marketingCampaign.update({ where: { id: campaign.id }, data: { status: "COMPLETED" } });
    }
  }

  if (result.processed > 0) {
    await audit({
      action: "marketing.queue.processed",
      entity: "marketing_queue",
      meta: { ...result },
    });
  }
  return result;
}

function unsubscribeUrlFor(phoneE164: string): string {
  // Deterministic HMAC-SHA256 token; MARKETING_UNSUBSCRIBE_SECRET should be
  // set in production (documented in .env.example). Determinism keeps links
  // in already-sent messages valid across restarts.
  const secret = process.env.MARKETING_UNSUBSCRIBE_SECRET?.trim();
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("MARKETING_UNSUBSCRIBE_SECRET must contain at least 32 UTF-8 bytes");
  }
  const token = unsubscribeToken(phoneE164, secret);
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim()?.replace(/\/+$/, "") || "https://www.vilasento.ir";
  return `${base}/marketing/unsubscribe?t=${token}`;
}
