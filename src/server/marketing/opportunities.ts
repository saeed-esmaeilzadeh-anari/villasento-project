/**
 * Divar opportunity monitor — HUMAN REVIEW ONLY, harvesting-free.
 *
 * Compliance boundary (matches the task restrictions verbatim):
 *  - Only officially authorized APIs or permitted data-access methods.
 *  - No CAPTCHA / authentication / anti-bot bypass — there is NO scraper
 *    here at all; entries arrive via MANUAL admin entry or an explicitly
 *    authorized API integration (env-gated, OFF by default).
 *  - No automatic extraction of phone numbers; the LeadOpportunity model
 *    has NO phone column and metaJson strips phone-like strings.
 *  - No automatic messaging: discovery and the permission to contact are
 *    structurally separated. An opportunity becomes a lead ONLY when the
 *    owner themselves opts in (public opt-in form / manual admin entry with
 *    documented consent).
 *  - Listing URLs + permitted non-sensitive metadata stored for human
 *    review, subject to platform terms.
 */

import { db } from "@/lib/db";
import {
  MARKETING_OPPORTUNITY_CATEGORIES, classifyOpportunity,
  isDivarListingUrl, sanitizeOpportunityMeta,
} from "@/lib/marketing/constants";
import { audit } from "@/server/audit";
import { badRequest, forbidden, notFound } from "@/server/http";
import type { SafeUser } from "@/server/session";

export type OpportunityInput = {
  externalUrl: string;
  title?: string | null;
  city?: string | null;
  district?: string | null;
  propertyType?: string | null;
  category?: string | null;
  priceRaw?: string | null;
  meta?: Record<string, unknown>;
  sourceKind?: "MANUAL" | "AUTHORIZED_API";
};

/**
 * Adds an opportunity for human review. `sourceKind=AUTHORIZED_API` is
 * accepted only when an authorized integration is actually configured via
 * env (MARKETING_DIVAR_AUTHORIZED=1 + documented partner agreement) —
 * otherwise the API route rejects it. Classification is keyword-based over
 * the six approved research categories.
 */
export async function addOpportunity(actor: SafeUser, input: OpportunityInput) {
  const url = input.externalUrl?.trim();
  if (!url) throw badRequest("لینک آگهی الزامی است");
  if (!isDivarListingUrl(url)) {
    throw badRequest("فقط لینک رسمی آگهی دیوار (https://divar.ir/v/…) پذیرفته می‌شود");
  }
  if (input.sourceKind === "AUTHORIZED_API" && process.env.MARKETING_DIVAR_AUTHORIZED?.trim() !== "1") {
    throw forbidden("منبع API مجاز دیوار پیکربندی نشده است؛ فقط ثبت دستی مجاز است");
  }

  const text = [input.title, input.category, input.propertyType, input.district, input.city]
    .filter(Boolean).join(" ");
  const classified = classifyOpportunity(text);
  const category =
    input.category && (MARKETING_OPPORTUNITY_CATEGORIES as readonly string[]).includes(input.category)
      ? input.category
      : classified?.category ?? null;

  const meta = sanitizeOpportunityMeta(input.meta);

  const row = await db.leadOpportunity.upsert({
    where: { sourcePlatform_externalUrl: { sourcePlatform: "DIVAR", externalUrl: url } },
    create: {
      sourcePlatform: "DIVAR",
      sourceKind: input.sourceKind ?? "MANUAL",
      externalUrl: url,
      title: input.title?.slice(0, 200) ?? null,
      city: input.city?.slice(0, 80) ?? "مشهد",
      district: input.district?.slice(0, 80) ?? null,
      propertyType: input.propertyType?.slice(0, 80) ?? null,
      category,
      priceRaw: input.priceRaw?.slice(0, 60) ?? null,
      metaJson: JSON.stringify(meta),
      matchedKeywords: (classified?.matched ?? []).join(", ").slice(0, 300),
    },
    update: {
      title: input.title?.slice(0, 200) ?? undefined,
      category: category ?? undefined,
      metaJson: JSON.stringify(meta),
    },
  });

  await audit({
    actorId: actor.id,
    action: "marketing.opportunity.added",
    entity: "lead_opportunity",
    entityId: row.id,
    meta: { url, category, sourceKind: input.sourceKind ?? "MANUAL" },
  });
  return row;
}

export async function listOpportunities(opts: {
  status?: string; category?: string; q?: string; page?: number;
}) {
  const page = Math.max(1, Number(opts.page) || 1);
  const take = 25;
  const where: Record<string, unknown> = {};
  if (opts.status && opts.status !== "ALL") where.status = opts.status;
  if (opts.category && opts.category !== "ALL") where.category = opts.category;
  if (opts.q?.trim()) {
    const q = opts.q.trim().slice(0, 80);
    where.OR = [{ title: { contains: q } }, { externalUrl: { contains: q } }, { notes: { contains: q } }];
  }
  const [items, total] = await Promise.all([
    db.leadOpportunity.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * take, take,
    }),
    db.leadOpportunity.count({ where }),
  ]);
  return { items, total, page, pageSize: take };
}

/**
 * Human review transition. `CONTACTED_WITH_CONSENT` can ONLY be set when the
 * promoted lead actually exists and has valid consent — enforced here.
 */
export async function reviewOpportunity(
  actor: SafeUser,
  id: string,
  action: "REVIEWED" | "REJECTED" | "IRRELEVANT" | "CONTACTED_WITH_CONSENT",
  notes?: string
) {
  const row = await db.leadOpportunity.findUnique({ where: { id } });
  if (!row) throw notFound("فرصت یافت نشد");

  if (action === "CONTACTED_WITH_CONSENT") {
    if (!row.promotedLeadId) {
      throw badRequest("ابتدا باید مالک از طریق فرم رضایت‌دار وارد CRM شود");
    }
    const lead = await db.marketingLead.findUnique({ where: { id: row.promotedLeadId } });
    if (!lead || lead.consentStatus !== "GRANTED") {
      throw badRequest("تماس فقط با رضایت مستند مالک مجاز است");
    }
  }

  const updated = await db.leadOpportunity.update({
    where: { id },
    data: { status: action, reviewedById: actor.id, notes: notes?.slice(0, 1000) },
  });
  await audit({
    actorId: actor.id,
    action: `marketing.opportunity.${action.toLowerCase()}`,
    entity: "lead_opportunity",
    entityId: id,
  });
  return updated;
}

/** Links an opportunity to a CRM lead created through consent-based channels. */
export async function promoteOpportunityToLead(actor: SafeUser, opportunityId: string, leadId: string) {
  const lead = await db.marketingLead.findUnique({ where: { id: leadId } });
  if (!lead) throw notFound("سرنخ یافت نشد");
  const updated = await db.leadOpportunity.update({
    where: { id: opportunityId },
    data: { promotedLeadId: leadId, status: "REVIEWED", reviewedById: actor.id },
  });
  await audit({
    actorId: actor.id,
    action: "marketing.opportunity.promoted",
    entity: "lead_opportunity",
    entityId: opportunityId,
    meta: { leadId },
  });
  return updated;
}

/** Integration status for the admin UI (never exposes credentials). */
export function authorizedSourceStatus() {
  const authorized = process.env.MARKETING_DIVAR_AUTHORIZED?.trim() === "1";
  return {
    sourceKind: "AUTHORIZED_API" as const,
    platform: "DIVAR",
    enabled: authorized,
    note: authorized
      ? "منبع مجاز فعال است — فقط متادیتای غیرحساس ذخیره می‌شود"
      : "غیرفعال: هیچ دریافت خودکاری وجود ندارد؛ ثبت دستی لینک برای بررسی انسانی",
    phoneHarvesting: "STRUCTURALLY_BLOCKED",
  };
}
