/**
 * Lead CRM service — creation, advanced search, CSV import with validation
 * and duplicate detection, consent-aware export, history timeline.
 *
 * Security:
 *  - Every caller passes through `src/server/services/marketing.ts` which
 *    enforces the admin role; nothing here is publicly callable except the
 *    dedicated opt-in form handler (publicSubscribe) which records consent.
 *  - Exports mask phone numbers by default; full-number export requires
 *    SUPER_ADMIN + explicit flag + audit entry (anti bulk-exfiltration).
 */

import { db } from "@/lib/db";
import {
  LEAD_SOURCES, isLeadSource, isLeadStatus,
} from "@/lib/marketing/constants";
import {
  normalizeIranianMobile, maskPhone,
} from "@/lib/marketing/phone";
import { grantConsent, hasValidConsent } from "./consent.ts";
import { audit } from "@/server/audit";
import type { SafeUser } from "@/server/session";

export type LeadListItem = {
  id: string;
  phoneMasked: string;
  fullName: string | null;
  city: string | null;
  propertyType: string | null;
  source: string;
  status: string;
  consentStatus: string;
  consentSource: string | null;
  consentAt: string | null;
  createdAt: string;
  lastInteractionAt: string | null;
  listingUrl: string | null;
};

function toListItem(l: {
  id: string; phoneE164: string; fullName: string | null; city: string | null;
  propertyType: string | null; source: string; status: string;
  consentStatus: string; consentSource: string | null; consentAt: Date | null;
  createdAt: Date; lastInteractionAt: Date | null; listingUrl: string | null;
}): LeadListItem {
  return {
    id: l.id,
    phoneMasked: maskPhone(l.phoneE164),
    fullName: l.fullName,
    city: l.city,
    propertyType: l.propertyType,
    source: l.source,
    status: l.status,
    consentStatus: l.consentStatus,
    consentSource: l.consentSource,
    consentAt: l.consentAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
    lastInteractionAt: l.lastInteractionAt?.toISOString() ?? null,
    listingUrl: l.listingUrl,
  };
}

export type LeadSearch = {
  q?: string;          // name / phone (full or last-digits) / notes
  status?: string;
  source?: string;
  city?: string;
  consent?: string;    // GRANTED|REVOKED|UNKNOWN
  from?: string; to?: string;
  page?: number; pageSize?: number;
  sort?: "createdAt" | "updatedAt" | "lastInteractionAt";
  dir?: "asc" | "desc";
};

export async function listLeads(search: LeadSearch) {
  const page = Math.max(1, Number(search.page) || 1);
  const pageSize = Math.min(100, Math.max(5, Number(search.pageSize) || 25));
  const where: Record<string, unknown> = {};

  if (search.q?.trim()) {
    const q = search.q.trim().replace(/[%_]/g, "");
    const digits = q.replace(/\D/g, "");
    const OR: Record<string, unknown>[] = [
      { fullName: { contains: q } },
      { adminNotes: { contains: q } },
    ];
    if (digits.length >= 3) {
      // match full normalized number or its tail
      OR.push({ phoneE164: { contains: digits.length >= 10 ? `+98${digits.slice(-10)}` : digits } });
    } else {
      OR.push({ phoneE164: { contains: q } });
    }
    where.OR = OR;
  }
  if (search.status && search.status !== "ALL" && isLeadStatus(search.status)) where.status = search.status;
  if (search.source && search.source !== "ALL" && isLeadSource(search.source)) where.source = search.source;
  if (search.city && search.city !== "ALL") where.city = { contains: search.city };
  if (search.consent && search.consent !== "ALL") where.consentStatus = search.consent;
  if (search.from || search.to) {
    where.createdAt = {
      ...(search.from ? { gte: new Date(search.from) } : {}),
      ...(search.to ? { lte: new Date(search.to + "T23:59:59.999Z") } : {}),
    };
  }

  const sortField = ["createdAt", "updatedAt", "lastInteractionAt"].includes(String(search.sort))
    ? (search.sort as "createdAt" | "updatedAt" | "lastInteractionAt")
    : "createdAt";
  const dir = search.dir === "asc" ? "asc" : "desc";

  const [rows, total] = await Promise.all([
    db.marketingLead.findMany({
      where,
      orderBy: { [sortField]: dir },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.marketingLead.count({ where }),
  ]);

  return { items: rows.map(toListItem), total, page, pageSize };
}

export type UpsertLeadInput = {
  phone: string;
  fullName?: string | null;
  city?: string | null;
  province?: string | null;
  propertyType?: string | null;
  propertyLocation?: string | null;
  listingUrl?: string | null;
  category?: string | null;
  adminNotes?: string | null;
  status?: string;
};

/** Manual admin-created lead (status NEW; consent untouched). */
export async function createLeadByAdmin(
  actor: SafeUser,
  input: UpsertLeadInput,
  meta: { ip?: string | null } = {}
) {
  const phoneE164 = normalizeIranianMobile(input.phone);
  if (!phoneE164) throw new Error("INVALID_PHONE");

  const existing = await db.marketingLead.findUnique({ where: { phoneE164 } });
  if (existing) throw new Error("DUPLICATE_PHONE");

  const status = input.status && isLeadStatus(input.status) ? input.status : "NEW";

  const lead = await db.marketingLead.create({
    data: {
      phoneE164,
      fullName: input.fullName?.slice(0, 120) ?? null,
      city: input.city?.slice(0, 80) ?? null,
      province: input.province?.slice(0, 80) ?? null,
      propertyType: input.propertyType?.slice(0, 80) ?? null,
      propertyLocation: input.propertyLocation?.slice(0, 160) ?? null,
      listingUrl: input.listingUrl?.slice(0, 400) ?? null,
      category: input.category?.slice(0, 80) ?? null,
      adminNotes: input.adminNotes?.slice(0, 2000) ?? null,
      source: "MANUAL",
      sourceRef: `admin:${actor.id}`,
      status,
      createdById: actor.id,
      lastInteractionAt: new Date(),
    },
  });

  await db.leadHistoryEvent.create({
    data: {
      leadId: lead.id,
      type: "CREATED",
      detail: JSON.stringify({ source: "MANUAL" }),
      actorId: actor.id,
    },
  });
  await audit({
    actorId: actor.id,
    action: "marketing.lead.created",
    entity: "marketing_lead",
    entityId: lead.id,
    meta: { phoneMasked: maskPhone(phoneE164), ip: meta.ip ?? undefined },
  });
  return lead;
}

export async function updateLeadByAdmin(
  actor: SafeUser,
  leadId: string,
  patch: {
    fullName?: string | null; city?: string | null; province?: string | null;
    propertyType?: string | null; propertyLocation?: string | null;
    listingUrl?: string | null; category?: string | null; adminNotes?: string | null;
    status?: string;
  }
) {
  const lead = await db.marketingLead.findUnique({ where: { id: leadId } });
  if (!lead) throw new Error("NOT_FOUND");

  const data: Record<string, unknown> = { lastInteractionAt: new Date() };
  for (const key of ["fullName", "city", "province", "propertyType", "propertyLocation", "listingUrl", "category", "adminNotes"] as const) {
    if (patch[key] !== undefined) data[key] = patch[key] === null ? null : String(patch[key]).slice(0, 400);
  }
  if (patch.status !== undefined) {
    if (!isLeadStatus(patch.status)) throw new Error("INVALID_STATUS");
    data.status = patch.status;
  }

  const updated = await db.marketingLead.update({ where: { id: leadId }, data });

  await db.leadHistoryEvent.create({
    data: {
      leadId,
      type: patch.status && patch.status !== lead.status ? "STATUS_CHANGED" : "NOTE",
      detail: JSON.stringify({
        by: actor.id,
        ...(patch.status && patch.status !== lead.status ? { from: lead.status, to: patch.status } : {}),
        fields: Object.keys(data).filter((k) => k !== "lastInteractionAt"),
      }),
      actorId: actor.id,
    },
  });
  await audit({
    actorId: actor.id,
    action: "marketing.lead.updated",
    entity: "marketing_lead",
    entityId: leadId,
    meta: { fields: Object.keys(data) },
  });
  return updated;
}

/** Full lead detail: timeline + consent ledger + recent messages (masked). */
export async function leadDetail(leadId: string) {
  const lead = await db.marketingLead.findUnique({
    where: { id: leadId },
    include: {
      history: { orderBy: { createdAt: "desc" }, take: 100 },
      consents: { orderBy: { createdAt: "desc" }, take: 50 },
      messages: { orderBy: { createdAt: "desc" }, take: 20, select: {
        id: true, channel: true, provider: true, status: true, toMask: true,
        sentAt: true, deliveredAt: true, providerStatus: true, lastError: true, createdAt: true,
      } },
    },
  });
  if (!lead) throw new Error("NOT_FOUND");
  const eligible = await hasValidConsent(leadId);
  return { lead: { ...lead, phoneMasked: maskPhone(lead.phoneE164) }, eligibleForMarketing: eligible };
}

// ─────────────────────────── CSV import ───────────────────────────
// Accepted header aliases (Persian + English). CSV must include a phone
// column; consent evidence MUST be documented for imported consent.

const HEADER_ALIASES: Record<string, string> = {
  "phone": "phone", "mobile": "phone", "شماره": "phone", "موبایل": "phone",
  "تلفن همراه": "phone", "شماره همراه": "phone", "شماره موبایل": "phone",
  "fullname": "fullName", "name": "fullName", "نام": "fullName",
  "نام و نام خانوادگی": "fullName", "نام کامل": "fullName",
  "city": "city", "شهر": "city", "province": "province", "استان": "province",
  "propertytype": "propertyType", "نوع ملک": "propertyType", "نوع": "propertyType",
  "location": "propertyLocation", "موقعیت": "propertyLocation", "محله": "propertyLocation",
  "listingurl": "listingUrl", "url": "listingUrl", "لینک": "listingUrl",
  "category": "category", "دسته": "category",
  "notes": "adminNotes", "یادداشت": "adminNotes",
  "consent": "consent", "رضایت": "consent", "consentevidence": "consentEvidence",
  "منبع رضایت": "consentEvidence",
};

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { cur.push(field); field = ""; }
    else if (c === "\n") { cur.push(field); rows.push(cur); cur = []; field = ""; }
    else field += c;
  }
  cur.push(field);
  rows.push(cur);
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

export type ImportReport = {
  totalRows: number;
  created: number;
  duplicatesInFile: number;
  duplicatesExisting: number;
  invalidRows: { row: number; reason: string; phoneMasked?: string }[];
  consentGranted: number;
  consentSkipped: number;
};

/**
 * Bulk CSV import with validation, duplicate detection and documented-consent
 * enforcement. A `consent` column with a truthy value is ONLY honored when
 * `consentEvidence` documents where the consent came from — otherwise the
 * lead is created with CONSENT_REQUIRED (never queued, never messaged).
 */
export async function importLeadsCsv(
  actor: SafeUser,
  csv: string,
  opts: { markConsentRequired?: boolean } = {}
): Promise<ImportReport> {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new Error("CSV_EMPTY");
  const header = rows[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? h.trim());
  const idx = (name: string) => header.indexOf(name);
  const phoneIdx = idx("phone");
  if (phoneIdx < 0) throw new Error("MISSING_PHONE_COLUMN");

  const report: ImportReport = {
    totalRows: rows.length - 1, created: 0, duplicatesInFile: 0,
    duplicatesExisting: 0, invalidRows: [], consentGranted: 0, consentSkipped: 0,
  };
  const seen = new Set<string>();

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const get = (name: string) => (idx(name) >= 0 ? String(cells[idx(name)] ?? "").trim() : "");
    const rawPhone = get("phone");
    const phoneE164 = normalizeIranianMobile(rawPhone);

    if (!phoneE164) {
      report.invalidRows.push({ row: r + 1, reason: rawPhone ? "INVALID_PHONE" : "MISSING_PHONE" });
      continue;
    }
    if (seen.has(phoneE164)) { report.duplicatesInFile++; continue; }
    seen.add(phoneE164);

    const exists = await db.marketingLead.findUnique({ where: { phoneE164 }, select: { id: true } });
    if (exists) { report.duplicatesExisting++; continue; }

    const consentClaim = get("consent").toLowerCase();
    const evidence = get("consentEvidence");
    const consentDocumented = ["true", "1", "yes", "بله", "دارد"].includes(consentClaim) && evidence.length > 0;

    const lead = await db.marketingLead.create({
      data: {
        phoneE164,
        fullName: get("fullName")?.slice(0, 120) || null,
        city: get("city")?.slice(0, 80) || null,
        province: get("province")?.slice(0, 80) || null,
        propertyType: get("propertyType")?.slice(0, 80) || null,
        propertyLocation: get("propertyLocation")?.slice(0, 160) || null,
        listingUrl: get("listingUrl")?.slice(0, 400) || null,
        category: get("category")?.slice(0, 80) || null,
        adminNotes: get("adminNotes")?.slice(0, 2000) || null,
        source: "CSV_IMPORT",
        sourceRef: `csv-import:${actor.id}:row${r + 1}`,
        status: "PENDING_REVIEW",
        createdById: actor.id,
        lastInteractionAt: new Date(),
      },
    });
    report.created++;

    await db.leadHistoryEvent.create({
      data: {
        leadId: lead.id,
        type: "IMPORTED",
        detail: JSON.stringify({ row: r + 1, by: actor.id }),
        actorId: actor.id,
      },
    });

    if (consentDocumented && !opts.markConsentRequired) {
      await grantConsent({
        leadId: lead.id,
        source: "CSV_IMPORT_DOCUMENTED",
        actor,
        evidence: { csvRow: r + 1, documentedAs: evidence.slice(0, 300) },
      });
      report.consentGranted++;
    } else {
      await db.marketingLead.update({
        where: { id: lead.id },
        data: { status: "CONSENT_REQUIRED" },
      });
      report.consentSkipped++;
    }
  }

  await audit({
    actorId: actor.id,
    action: "marketing.lead.import",
    entity: "marketing_lead",
    meta: { ...report, invalid: report.invalidRows.length },
  });
  return report;
}

/**
 * CSV export. Phones are MASKED unless `includeFullPhones` AND
 * SUPER_ADMIN role — full exports are audited explicitly.
 */
export async function exportLeadsCsv(
  actor: SafeUser,
  search: LeadSearch,
  includeFullPhones: boolean
): Promise<string> {
  const { items } = await listLeads({ ...search, page: 1, pageSize: 100 });

  // Re-fetch unmasked rows only when explicitly permitted.
  let rows: Array<Record<string, unknown>>;
  if (includeFullPhones && actor.role === "SUPER_ADMIN") {
    const leads = await db.marketingLead.findMany({
      where: buildExportWhere(search),
      orderBy: { createdAt: "desc" },
      take: 5000,
    });
    rows = leads.map((l) => ({
      phone: l.phoneE164, fullName: l.fullName ?? "", city: l.city ?? "",
      province: l.province ?? "", propertyType: l.propertyType ?? "",
      propertyLocation: l.propertyLocation ?? "", listingUrl: l.listingUrl ?? "",
      source: l.source, status: l.status, consentStatus: l.consentStatus,
      consentSource: l.consentSource ?? "", createdAt: l.createdAt.toISOString(),
    }));
    await audit({
      actorId: actor.id,
      action: "marketing.lead.export.full",
      entity: "marketing_lead",
      meta: { count: rows.length },
    });
  } else {
    rows = items.map((l) => ({
      phone: l.phoneMasked, fullName: l.fullName ?? "", city: l.city ?? "",
      province: "", propertyType: l.propertyType ?? "", propertyLocation: "",
      listingUrl: l.listingUrl ?? "", source: l.source, status: l.status,
      consentStatus: l.consentStatus, consentSource: l.consentSource ?? "",
      createdAt: l.createdAt,
    }));
    await audit({
      actorId: actor.id,
      action: "marketing.lead.export.masked",
      entity: "marketing_lead",
      meta: { count: rows.length, masked: true },
    });
  }

  const header = "phone,fullName,city,province,propertyType,propertyLocation,listingUrl,source,status,consentStatus,consentSource,createdAt";
  const body = rows.map((r) =>
    header.split(",").map((k) => {
      const v = String(r[k] ?? "");
      return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    }).join(",")
  ).join("\n");
  return header + "\n" + body;
}

function buildExportWhere(search: LeadSearch): Record<string, unknown> {
  const where: Record<string, unknown> = {};
  if (search.status && search.status !== "ALL" && isLeadStatus(search.status)) where.status = search.status;
  if (search.source && search.source !== "ALL" && isLeadSource(search.source)) where.source = search.source;
  if (search.consent && search.consent !== "ALL") where.consentStatus = search.consent;
  return where;
}

/** Public opt-in: creates the lead (or returns existing) and records consent. */
export async function publicSubscribe(input: {
  phone: string;
  fullName?: string | null;
  city?: string | null;
  propertyType?: string | null;
  listingUrl?: string | null;
  consentAccepted: boolean;
  ip?: string | null;
  userAgent?: string | null;
}) {
  if (!input.consentAccepted) throw new Error("CONSENT_REQUIRED");
  const phoneE164 = normalizeIranianMobile(input.phone);
  if (!phoneE164) throw new Error("INVALID_PHONE");

  // Suppressed numbers must not re-enter marketing.
  const suppressed = await db.messageSuppression.findUnique({ where: { phoneE164 } });
  if (suppressed && suppressed.reason !== "ADMIN") {
    // A previously-unsubscribed person explicitly opts back in → lift suppression.
    await db.messageSuppression.delete({ where: { phoneE164 } });
  } else if (suppressed && suppressed.reason === "ADMIN") {
    throw new Error("SUPPRESSED");
  }

  // Re-opt-in may only advance early-stage lanes. Terminal states — BLOCKED,
  // CONVERTED, RESPONDED, MESSAGE_* — are never rewritten here: in
  // particular a BLOCKED lead must not be able to self-unblock through the
  // public form.
  const existing = await db.marketingLead.findUnique({
    where: { phoneE164 },
    select: { status: true },
  });
  const statusUpdate =
    existing && ["NEW", "PENDING_REVIEW", "CONSENT_REQUIRED", "UNSUBSCRIBED"].includes(existing.status)
      ? { status: "QUALIFIED" }
      : {};

  const lead = await db.marketingLead.upsert({
    where: { phoneE164 },
    create: {
      phoneE164,
      fullName: input.fullName?.slice(0, 120) ?? null,
      city: input.city?.slice(0, 80) ?? null,
      propertyType: input.propertyType?.slice(0, 80) ?? null,
      listingUrl: input.listingUrl?.slice(0, 400) ?? null,
      source: "SUBSCRIPTION_FORM",
      sourceRef: "public-optin",
      status: "QUALIFIED",
      consentStatus: "GRANTED",
      lastInteractionAt: new Date(),
    },
    update: { lastInteractionAt: new Date(), ...statusUpdate },
  });

  await grantConsent({
    leadId: lead.id,
    source: "OPTIN_FORM",
    actorType: "LEAD_SELF",
    evidence: { form: "marketing-subscribe", policyVersion: "2026-12-24" },
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
  });

  return { id: lead.id, phoneMasked: maskPhone(phoneE164) };
}
