import { db } from "@/lib/db";
import { badRequest } from "@/server/http";

/**
 * Audience service — first-party audience definitions resolved with real
 * SQL against existing tables (favorites, views, leads, bookings). No
 * third-party audience upload; GA4 audience equivalents are documented in
 * docs/retargeting/ga4-audiences.md and marked kind=ga4_mirror.
 */

export type AudienceDefinition = {
  /** Favoriters of listings inside these region ids (empty = all regions). */
  regionIds?: string[];
  /** Users who submitted a lead/visit request (optional filter). */
  requireLead?: boolean;
  /** Users who completed a booking (optional filter). */
  requireBooking?: boolean;
  /** Minimum distinct published listings viewed (multi-viewer audiences). */
  minViews?: number;
};

export type BuiltinAudience = {
  slug: string;
  name: string;
  description: string;
  kind: "first_party" | "ga4_mirror";
  definition: AudienceDefinition;
};

/**
 * The eight built-in audiences (task requirement). GA4 mirror rows document
 * the equivalent GA4 audience definition; they resolve to nothing by
 * themselves — they are documentation anchors surfaced in the admin panel.
 */
export const BUILTIN_AUDIENCES: BuiltinAudience[] = [
  {
    slug: "rent-visitors",
    name: "بازدیدکنندگان اجاره",
    description: "کاربرانی که آگهی‌های اجاره (RENT) را دیده‌اند",
    kind: "first_party",
    definition: { minViews: 1, requireBooking: false },
  },
  {
    slug: "buy-visitors",
    name: "بازدیدکنندگان خرید",
    description: "کاربرانی که آگهی‌های فروش (SALE) را دیده‌اند",
    kind: "first_party",
    definition: { minViews: 1 },
  },
  {
    slug: "garden-villa-visitors",
    name: "بازدیدکنندگان باغ‌ویلا",
    description: "کاربرانی که آگهی نوع باغ‌ویلا را دیده‌اند",
    kind: "first_party",
    definition: { minViews: 1 },
  },
  {
    slug: "region-interested",
    name: "علاقه‌مندان مناطق منتخب",
    description: "کاربران با نشان‌کردن یا سرنخ در مناطق منتخب",
    kind: "first_party",
    definition: {},
  },
  {
    slug: "multi-listing-viewers",
    name: "متصفحان چند آگهی",
    description: "کاربرانی که حداقل ۳ آگهی منتشرشده را دیده‌اند",
    kind: "first_party",
    definition: { minViews: 3 },
  },
  {
    slug: "favoriters",
    name: "نشان‌کنندگان ملک",
    description: "کاربرانی که حداقل یک ملک نشان کرده‌اند",
    kind: "first_party",
    definition: {},
  },
  {
    slug: "lead-completers",
    name: "تکمیل‌کنندگان سرنخ",
    description: "کاربرانی که فرم سرنخ/بازدید را ارسال کرده‌اند",
    kind: "first_party",
    definition: { requireLead: true },
  },
  {
    slug: "bookers",
    name: "تکمیل‌کنندگان رزرو",
    description: "کاربرانی که رزرو تکمیل کرده‌اند",
    kind: "first_party",
    definition: { requireBooking: true },
  },
];

/** Insert any missing built-in audiences (idempotent, called by scheduler). */
export async function ensureBuiltinAudiences(): Promise<void> {
  for (const audience of BUILTIN_AUDIENCES) {
    await db.retargetingAudience.upsert({
      where: { slug: audience.slug },
      create: {
        slug: audience.slug,
        name: audience.name,
        description: audience.description,
        kind: audience.kind,
        definition: JSON.stringify(audience.definition),
      },
      update: {},
    });
  }
}

export async function listAudiences() {
  const rows = await db.retargetingAudience.findMany({ orderBy: { slug: "asc" } });
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.kind === "ga4_mirror") continue;
    try {
      counts.set(row.slug, (await resolveAudienceUserIds(row.slug)).length);
    } catch {
      counts.set(row.slug, 0);
    }
  }
  return rows.map((row) => ({
    id: row.id, slug: row.slug, name: row.name, description: row.description,
    kind: row.kind, definition: row.definition, userCount: counts.get(row.slug) ?? null,
  }));
}

/**
 * Resolve an audience slug to concrete user ids.
 * All queries run against REAL first-party data — no external service.
 */
export async function resolveAudienceUserIds(slug: string): Promise<string[]> {
  const row = await db.retargetingAudience.findUnique({ where: { slug } });
  if (!row) throw badRequest("مخاطب یافت نشد");
  if (row.kind === "ga4_mirror") return [];
  let definition: AudienceDefinition = {};
  try { definition = JSON.parse(row.definition) as AudienceDefinition; } catch { /* keep empty */ }

  const regionIds = Array.isArray(definition.regionIds) ? definition.regionIds.filter(Boolean) : [];
  const ids = new Set<string>();

  // Favoriters (optionally region-scoped, transaction-type split for RENT/SALE)
  if (slug === "rent-visitors" || slug === "buy-visitors" || slug === "garden-villa-visitors" || slug === "region-interested" || slug === "favoriters") {
    const propertyWhere: Record<string, unknown> = { status: "PUBLISHED" };
    if (slug === "rent-visitors") propertyWhere.transactionType = "RENT";
    if (slug === "buy-visitors") propertyWhere.transactionType = "SALE";
    if (slug === "garden-villa-visitors") propertyWhere.type = "GARDEN_VILLA";
    if (slug === "region-interested" && regionIds.length) propertyWhere.regionId = { in: regionIds };
    const favorites = await db.favorite.findMany({
      where: { property: { is: propertyWhere } },
      select: { userId: true },
      distinct: ["userId"],
    });
    for (const f of favorites) ids.add(f.userId);
    if (slug !== "favoriters") {
      // viewers of matching published listings (PropertyView with VIEW kind)
      const views = await db.propertyView.findMany({
        where: { kind: "VIEW", property: { is: propertyWhere }, userId: { not: null } },
        select: { userId: true },
        distinct: ["userId"],
      });
      for (const v of views) if (v.userId) ids.add(v.userId);
    }
  }

  // Multi-viewer audiences
  if (slug === "multi-listing-viewers" || (definition.minViews ?? 0) > 1) {
    const min = definition.minViews ?? 3;
    const grouped = await db.propertyView.groupBy({
      by: ["userId"],
      where: { kind: "VIEW", userId: { not: null }, property: { status: "PUBLISHED" } },
      _count: { propertyId: true },
    });
    for (const g of grouped) {
      if (g._count.propertyId >= min && g.userId) ids.add(g.userId);
    }
  }

  // Lead submitters (visit requests are the lead form of record)
  if (slug === "lead-completers" || definition.requireLead) {
    const leads = await db.visitRequest.findMany({
      where: { userId: { not: null } },
      select: { userId: true },
      distinct: ["userId"],
    });
    for (const l of leads) if (l.userId) ids.add(l.userId);
  }

  // Bookers (completed = confirmed/completed statuses in the booking flow)
  if (slug === "bookers" || definition.requireBooking) {
    const bookings = await db.booking.findMany({
      where: { status: { in: ["CONFIRMED", "COMPLETED"] } },
      select: { userId: true },
      distinct: ["userId"],
    });
    for (const b of bookings) ids.add(b.userId);
  }

  return [...ids];
}

/**
 * Users whose saved searches match a freshly published listing
 * (scenario: saved_search_match). SavedSearch.queryJson holds the raw
 * search filters; the region/city/transaction-type filters are evaluated.
 */
export async function usersMatchingSavedSearch(listing: {
  regionId: string | null;
  cityId: string | null;
  transactionType: string;
  type: string;
}): Promise<string[]> {
  const searches = await db.savedSearch.findMany({
    where: { user: { isBlocked: false } },
    select: { userId: true, queryJson: true },
  });
  const matched = new Set<string>();
  for (const search of searches) {
    let q: Record<string, unknown> = {};
    try { q = JSON.parse(search.queryJson) as Record<string, unknown>; } catch { continue; }
    const regions = Array.isArray(q.regions) ? (q.regions as string[]) : [];
    const cities = Array.isArray(q.cities) ? (q.cities as string[]) : [];
    const tt = typeof q.tt === "string" ? q.tt : null;
    const types = Array.isArray(q.types) ? (q.types as string[]) : [];
    let ok = true;
    if (regions.length) ok = ok && !!listing.regionId && regions.includes(listing.regionId);
    if (cities.length && listing.cityId) ok = ok && cities.includes(listing.cityId);
    if (cities.length && !listing.cityId) ok = false;
    if (tt) ok = ok && listing.transactionType === tt;
    if (types.length) ok = ok && types.includes(listing.type);
    if (ok) matched.add(search.userId);
  }
  return [...matched];
}
