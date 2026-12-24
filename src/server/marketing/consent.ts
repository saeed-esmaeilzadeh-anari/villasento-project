/**
 * Consent & suppression management — the mandatory security core of the
 * marketing module.
 *
 * Contracts:
 *  - Consent is an APPEND-ONLY ledger (MarketingConsent). The newest row per
 *    lead wins; its fields are projected onto MarketingLead for filtering.
 *  - Unsubscribe writes BOTH a consent revocation row and a MessageSuppression
 *    row (defense in depth), plus a LeadHistoryEvent and an AuditLog entry.
 *  - `hasValidConsent` is the single gate used by eligibility AND by the
 *    queue right before each send.
 *  - A phone number being public in an advertisement is NEVER treated as
 *    consent — only explicit, sourced, versioned consent rows count.
 */

import { db } from "@/lib/db";
import { CONSENT_POLICY_VERSION } from "@/lib/marketing/constants";
import type { SafeUser } from "@/server/session";
import { audit } from "@/server/audit";

export type ConsentSource =
  | "OPTIN_FORM"
  | "BOTS_SUBSCRIBE"
  | "MANUAL_ADMIN"
  | "CSV_IMPORT_DOCUMENTED"
  | "API_INTEGRATION"
  | "UNSUBSCRIBE_LINK";

export type GrantConsentInput = {
  leadId: string;
  source: ConsentSource;
  actorType?: "LEAD_SELF" | "ADMIN" | "SYSTEM";
  actor?: SafeUser | null;
  evidence?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
  channel?: string;
};

/** Records an explicit consent grant and updates the lead projection. */
export async function grantConsent(input: GrantConsentInput) {
  const now = new Date();
  const existing = await db.marketingLead.findUnique({
    where: { id: input.leadId },
    select: { id: true, status: true },
  });
  if (!existing) return null;

  const consent = await db.marketingConsent.create({
    data: {
      leadId: input.leadId,
      granted: true,
      source: input.source,
      channel: input.channel ?? "ALL",
      textVersion: CONSENT_POLICY_VERSION,
      evidence: JSON.stringify(input.evidence ?? {}),
      actorType: input.actorType ?? (input.actor ? "ADMIN" : "LEAD_SELF"),
      actorId: input.actor?.id ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
    },
  });

  await db.marketingLead.update({
    where: { id: input.leadId },
    data: {
      consentStatus: "GRANTED",
      consentSource: input.source,
      consentAt: now,
      consentVersion: CONSENT_POLICY_VERSION,
      // Only early-stage lanes advance to QUALIFIED; never downgrade an
      // already-CONVERTED / RESPONDED lead by re-granting consent.
      ...(["NEW", "PENDING_REVIEW", "CONSENT_REQUIRED"].includes(existing.status)
        ? { status: "QUALIFIED" }
        : {}),
      lastInteractionAt: now,
    },
  });

  await db.leadHistoryEvent.create({
    data: {
      leadId: input.leadId,
      type: "CONSENT_GRANTED",
      detail: JSON.stringify({ source: input.source, textVersion: CONSENT_POLICY_VERSION }),
      actorId: input.actor?.id ?? null,
    },
  });

  await audit({
    actorId: input.actor?.id ?? null,
    action: "marketing.consent.granted",
    entity: "marketing_lead",
    entityId: input.leadId,
    meta: { source: input.source, actorType: input.actorType ?? (input.actor ? "ADMIN" : "LEAD_SELF") },
  });

  return consent;
}

/** Records a consent revocation + adds global suppression + history + audit. */
export async function revokeConsent(opts: {
  leadId: string;
  source: ConsentSource;
  reason?: "UNSUBSCRIBED" | "ADMIN";
  actorType?: "LEAD_SELF" | "ADMIN" | "SYSTEM";
  actor?: SafeUser | null;
  ip?: string | null;
  userAgent?: string | null;
  detail?: Record<string, unknown>;
}) {
  const lead = await db.marketingLead.findUnique({ where: { id: opts.leadId } });
  if (!lead) return null;

  const now = new Date();
  await db.marketingConsent.create({
    data: {
      leadId: opts.leadId,
      granted: false,
      source: opts.source,
      channel: "ALL",
      textVersion: CONSENT_POLICY_VERSION,
      evidence: JSON.stringify(opts.detail ?? {}),
      actorType: opts.actorType ?? (opts.actor ? "ADMIN" : "LEAD_SELF"),
      actorId: opts.actor?.id ?? null,
      ip: opts.ip ?? null,
      userAgent: opts.userAgent?.slice(0, 300) ?? null,
    },
  });

  // Global suppression — checked at queue-build AND immediately pre-send.
  await db.messageSuppression.upsert({
    where: { phoneE164: lead.phoneE164 },
    create: {
      phoneE164: lead.phoneE164,
      leadId: lead.id,
      reason: opts.reason === "ADMIN" ? "ADMIN" : "UNSUBSCRIBED",
      source: opts.source,
      actorId: opts.actor?.id ?? null,
      detail: JSON.stringify(opts.detail ?? {}),
    },
    update: {
      reason: opts.reason === "ADMIN" ? "ADMIN" : "UNSUBSCRIBED",
      leadId: lead.id,
    },
  });

  await db.marketingLead.update({
    where: { id: opts.leadId },
    data: {
      consentStatus: "REVOKED",
      consentSource: opts.source,
      consentAt: now,
      status: "UNSUBSCRIBED",
      lastInteractionAt: now,
    },
  });

  await db.leadHistoryEvent.create({
    data: {
      leadId: opts.leadId,
      type: "UNSUBSCRIBED",
      detail: JSON.stringify({ source: opts.source, ...(opts.detail ?? {}) }),
      actorId: opts.actor?.id ?? null,
    },
  });

  await audit({
    actorId: opts.actor?.id ?? null,
    action: "marketing.consent.revoked",
    entity: "marketing_lead",
    entityId: opts.leadId,
    meta: { source: opts.source },
  });

  return true;
}

/** The single consent gate. `channel` narrows when consent was channel-scoped. */
export async function hasValidConsent(leadId: string, channel = "ALL"): Promise<boolean> {
  const lead = await db.marketingLead.findUnique({
    where: { id: leadId },
    select: { id: true, phoneE164: true, consentStatus: true, status: true },
  });
  if (!lead) return false;
  if (lead.status === "BLOCKED" || lead.status === "UNSUBSCRIBED") return false;
  if (lead.consentStatus !== "GRANTED") return false;

  // Defense in depth: suppression list is authoritative.
  const suppressed = await db.messageSuppression.findUnique({
    where: { phoneE164: lead.phoneE164 },
  });
  if (suppressed && (suppressed.channel === "ALL" || suppressed.channel === channel)) return false;

  return true;
}

/** Newest consent row for a lead (audit view). */
export async function consentHistory(leadId: string, limit = 50) {
  return db.marketingConsent.findMany({
    where: { leadId },
    orderBy: { createdAt: "desc" },
    take: Math.min(limit, 100),
  });
}

/** Suppression list for the admin UI (paged). */
export async function listSuppressions(page = 1, pageSize = 50) {
  const take = Math.min(pageSize, 100);
  const [items, total] = await Promise.all([
    db.messageSuppression.findMany({
      orderBy: { createdAt: "desc" },
      skip: (Math.max(1, page) - 1) * take,
      take,
    }),
    db.messageSuppression.count(),
  ]);
  return { items, total, page: Math.max(1, page), pageSize: take };
}
