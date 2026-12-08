import { db } from "@/lib/db";
import { badRequest, forbidden, notFound } from "../http";
import { audit } from "../audit";
import { requireUser, type SafeUser } from "../session";
export type { SafeUser };
import { todayStr, addDays } from "../dates";
import { getSetting, getSettingNumber } from "../settings";
import { placeSlug, propertyTypeEn, cityNameToSlug, citySlugToName } from "@/lib/placeSlug";
import { regionWithDescendantsIds } from "./regions";
import { parseStoredPropertyVideos, serializePropertyVideos, type PropertyVideo } from "@/lib/propertyVideos";
import { notifyEvent } from "@/server/bots/events";
import { computeListingScore } from "@/lib/listingScore";
import { trustSummary, VERIFICATION_KINDS } from "./verification";

export { cityNameToSlug, citySlugToName };

// ──────────────────────────── Domain constants ────────────────────────────

export const PROPERTY_TYPES: Record<string, string> = {
  GARDEN: "باغ",
  VILLA: "ویلا",
  GARDEN_VILLA: "باغ‌ویلا",
  HOUSE: "خانه ویلایی",
  APARTMENT: "آپارتمان",
  LAND: "زمین و کلنگی",
};

export const TRANSACTION_TYPES: Record<string, string> = {
  SALE: "فروش",
  RAHN: "رهن کامل",
  RAHN_RENT: "رهن و اجاره",
  RENT: "اجاره ماهانه",
  STAY: "اقامت روزانه", // اقامتگاه قابل رزرو (basePrice > 0) — بخش /stay
};

export const DOCUMENT_STATUS: Record<string, string> = {
  MALIKI: "مالکیتی",
  SIX_DANG: "شش‌دانگ",
  SINGLE_SHEET: "تک‌برگ",
  WATHIQI: "واعثی/وثیقه‌ای",
  COLLECTIVE: "تفکیکی/قولنامه‌ای",
  WITHOUT_DOC: "بدون سند",
};

export const CONTACT_PREFS: Record<string, string> = {
  CALL: "تماس تلفنی",
  MESSAGE: "پیام در سایت",
  BOTH: "تماس یا پیام",
};

/** All valid listing statuses + Persian labels */
export const LISTING_STATUS: Record<string, string> = {
  DRAFT: "پیش‌نویس",
  PENDING: "در انتظار تأیید",
  APPROVED: "تأییدشده (منتشرنشده)",
  PUBLISHED: "منتشرشده",
  REJECTED: "ردشده",
  EXPIRED: "منقضی‌شده",
  ARCHIVED: "بایگانی",
};
export const LISTING_STATUSES = Object.keys(LISTING_STATUS);

/** Publicly visible statuses */
export const PUBLIC_STATUSES = ["PUBLISHED"];

const AMIN_ROLES = ["ADMIN", "SUPER_ADMIN"];

export function isAdmin(user: Pick<SafeUser, "role">) {
  return AMIN_ROLES.includes(user.role);
}

// ──────────────────────────── Helpers ────────────────────────────

function genCode(): string {
  return "VS-" + Math.random().toString(36).slice(2, 8).toUpperCase();
}

// ── SEO-friendly slug ────────────────────────────
// Format: {type-en}-{city-en}[-{area-en}]-{size}m-{code}
// e.g. "villa-tehran-lavasan-300m-vs3i82je" — ASCII-only, unique (code suffix)
// (type/city transliteration lives in @/lib/placeSlug — shared with client)

/** Build the SEO slug for a listing (type + location + size + code) */
function buildSlug(p: {
  type: string; code: string; landArea: number | null; buildArea: number | null;
  city: { name: string } | null; area: { name: string } | null;
  region?: { nameEn: string } | null;
}): string {
  const parts: string[] = [];
  parts.push(propertyTypeEn(p.type));
  if (p.region?.nameEn) {
    // exact Latin slug of the region (village/road level) — most SEO-specific
    parts.push(p.region.nameEn);
  }
  const city = placeSlug(p.city?.name);
  if (city && !p.region?.nameEn) parts.push(city);
  const area = placeSlug(p.area?.name);
  if (area && area !== city && !p.region?.nameEn) parts.push(area);
  const size = p.landArea ?? p.buildArea;
  if (size && size > 0) parts.push(`${size}m`);
  parts.push(p.code.toLowerCase().replace("vs-", "vs"));
  const slug = parts.filter(Boolean).join("-").slice(0, 120);
  return slug || p.code.toLowerCase();
}

/** Assign a unique slug (suffix -2, -3… on conflict) */
async function assignSlug(base: string, propertyId: string): Promise<string> {
  let slug = base;
  for (let i = 2; i < 30; i++) {
    const clash = await db.property.findFirst({ where: { slug, id: { not: propertyId } }, select: { id: true } });
    if (!clash) return slug;
    slug = `${base}-${i}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export type PropertyCardData = ReturnType<typeof mapCard>;

/** Lazy expiry: flip PUBLISHED listings past expiresAt to EXPIRED (single-row cheap check) */
async function lazyExpire(id?: string) {
  try {
    const where = id
      ? { id, status: "PUBLISHED", expiresAt: { lt: new Date() } }
      : { status: "PUBLISHED", expiresAt: { lt: new Date() } };
    await db.property.updateMany({ where, data: { status: "EXPIRED" } });
  } catch { /* non-fatal */ }
}

function priceWhere(p: { transactionTypes?: string[]; minPrice?: number; maxPrice?: number }): unknown[] | null {
  const tts = p.transactionTypes?.length ? p.transactionTypes : Object.keys(TRANSACTION_TYPES);
  const or: unknown[] = [];
  for (const tt of tts) {
    const cond: Record<string, unknown> = { transactionType: tt };
    const range: Record<string, unknown> = {};
    if (p.minPrice != null) range.gte = p.minPrice;
    if (p.maxPrice != null) range.lte = p.maxPrice;
    if (Object.keys(range).length) {
      if (tt === "SALE") cond.salePrice = range;
      else if (tt === "RAHN") cond.rahnAmount = range;
      else if (tt === "STAY") cond.rentAmount = range; // اقامتگاه‌ها: قیمت پایه شبانه
      else cond.rentAmount = range;
    }
    or.push(cond);
  }
  return or.length ? or : null;
}

// ──────────────────────────── Search (server-side) ────────────────────────────

export type SearchParams = {
  q?: string;
  provinceId?: string;
  cityId?: string;
  areaId?: string;
  /** Region scopes (id or Latin slug) — includes all descendants */
  regions?: string[];
  transactionTypes?: string[];
  types?: string[];
  minPrice?: number;
  maxPrice?: number;
  minLand?: number;
  maxLand?: number;
  minBuild?: number;
  maxBuild?: number;
  minBedrooms?: number;
  amenities?: string[]; // amenity keys
  documentStatus?: string;
  negotiableOnly?: boolean;
  featuredOnly?: boolean;
  bbox?: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  sort?: "NEWEST" | "PRICE_ASC" | "PRICE_DESC" | "MOST_VIEWED";
  page?: number;
  pageSize?: number;
};

export async function searchProperties(p: SearchParams) {
  await lazyExpire();
  const page = Math.max(1, p.page ?? 1);
  const configuredSize = await getSettingNumber("listing.pageSize", 12);
  const pageSize = Math.min(36, Math.max(1, p.pageSize ?? configuredSize));

  const where: Record<string, unknown> = { status: "PUBLISHED" };

  if (p.q) {
    where.OR = [
      { title: { contains: p.q } },
      { description: { contains: p.q } },
      { address: { contains: p.q } },
      { code: { contains: p.q.toUpperCase() } },
    ];
  }
  if (p.cityId) where.cityId = p.cityId;
  if (p.provinceId) where.city = { provinceId: p.provinceId };
  if (p.areaId) where.areaId = p.areaId;
  if (p.regions?.length) {
    // resolve each region scope to itself + descendants (real region-ID links)
    const idLists = await Promise.all(p.regions.map((r) => regionWithDescendantsIds(r)));
    const ids = [...new Set(idLists.flat())];
    if (!ids.length) {
      // unknown/inactive region → match nothing instead of returning unrelated results
      where.id = "__no_match__";
    } else if (ids.length === 1) {
      where.regionId = ids[0];
    } else {
      where.regionId = { in: ids };
    }
  }
  if (p.transactionTypes?.length) where.transactionType = { in: p.transactionTypes };
  if (p.types?.length) where.type = { in: p.types };
  if (p.documentStatus) where.documentStatus = p.documentStatus;
  if (p.negotiableOnly) where.negotiable = true;
  if (p.featuredOnly) where.isFeatured = true;
  if (p.minBedrooms != null) where.bedrooms = { gte: p.minBedrooms };
  if (p.minLand != null || p.maxLand != null) {
    where.landArea = {
      ...(p.minLand != null ? { gte: p.minLand } : {}),
      ...(p.maxLand != null ? { lte: p.maxLand } : {}),
    };
  }
  if (p.minBuild != null || p.maxBuild != null) {
    where.buildArea = {
      ...(p.minBuild != null ? { gte: p.minBuild } : {}),
      ...(p.maxBuild != null ? { lte: p.maxBuild } : {}),
    };
  }
  const priceOr = priceWhere(p);
  if (priceOr) where.AND = [...((where.AND as unknown[]) ?? []), { OR: priceOr }];

  if (p.amenities?.length) {
    where.amenities = { some: { amenity: { key: { in: p.amenities } } } };
  }
  if (p.bbox) {
    where.lat = { gte: p.bbox.minLat, lte: p.bbox.maxLat };
    where.lng = { gte: p.bbox.minLng, lte: p.bbox.maxLng };
  }

  const orderBy: Record<string, string | object>[] =
    p.sort === "PRICE_ASC" ? [{ salePrice: "asc" }, { rahnAmount: "asc" }, { rentAmount: "asc" }]
    : p.sort === "PRICE_DESC" ? [{ salePrice: "desc" }, { rahnAmount: "desc" }, { rentAmount: "desc" }]
    : p.sort === "MOST_VIEWED" ? [{ viewCount: "desc" }]
    : [{ isFeatured: "desc" }, { createdAt: "desc" }];

  const [total, items, allIds] = await Promise.all([
    db.property.count({ where }),
    db.property.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        city: { include: { province: true } },
        area: true,
        region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true, parentId: true } },
        images: { orderBy: { sort: "asc" } },
        amenities: { include: { amenity: true } },
        host: { select: { fullName: true, isHostVerified: true } },
        agent: { select: { fullName: true, isHostVerified: true } },
      },
    }),
    // For map view: fetch coordinates of ALL matching items (bounded)
    db.property.findMany({
      where,
      select: { id: true, lat: true, lng: true },
      take: 200,
    }),
  ]);

  return {
    items: items.map(mapCard),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    pins: allIds.filter((x) => x.lat != null && x.lng != null),
  };
}

export type PropertyRow = {
  id: string; code: string; slug?: string | null; title: string; type: string; transactionType: string;
  hostId: string; agentId: string | null;
  cityId: string | null; city: { name: string; province: { name: string } } | null;
  areaId: string | null; area: { name: string } | null;
  regionId: string | null; region: { id: string; name: string; nameEn: string; type: string; geoStatus: string } | null;
  address: string; lat: number | null; lng: number | null;
  landArea: number | null; buildArea: number | null;
  bedrooms: number; bathrooms: number; floors: number; buildYear: number | null;
  documentStatus: string; salePrice: number | null; rahnAmount: number | null;
  rentAmount: number | null; negotiable: boolean; paymentTerms: string | null;
  amenitiesExtra: string; videoUrl: string | null; videoPosterUrl: string | null; tourUrl: string | null;
  contactName: string | null; contactPhone: string | null; contactPreference: string;
  description: string; status: string; rejectionReason: string | null;
  publishedAt: Date | null; expiresAt: Date | null; isFeatured: boolean;
  ratingAvg: number; reviewCount: number; viewCount: number;
  createdAt: Date; updatedAt: Date;
  images: { url: string; sort: number }[];
  amenities: { amenity: { key: string; name: string; icon: string } }[];
  host: { fullName: string | null; isHostVerified: boolean } | null;
  agent?: { fullName: string | null; isHostVerified: boolean } | null;
};

export function mapCard(pr: PropertyRow) {
  const locLabel = pr.region?.name ?? pr.area?.name ?? pr.city?.name ?? "";
  return {
    id: pr.id,
    code: pr.code,
    slug: pr.slug ?? null,
    title: pr.title,
    type: pr.type,
    typeLabel: PROPERTY_TYPES[pr.type] ?? pr.type,
    transactionType: pr.transactionType,
    ttLabel: TRANSACTION_TYPES[pr.transactionType] ?? pr.transactionType,
    city: pr.city?.name ?? null,
    province: pr.city?.province?.name ?? null,
    area: pr.area?.name ?? null,
    region: pr.region
      ? { id: pr.region.id, name: pr.region.name, nameEn: pr.region.nameEn, type: pr.region.type, geoStatus: pr.region.geoStatus }
      : null,
    locationLabel: locLabel,
    regionSlug: pr.region?.nameEn ?? null,
    address: pr.address,
    landArea: pr.landArea,
    buildArea: pr.buildArea,
    bedrooms: pr.bedrooms,
    bathrooms: pr.bathrooms,
    buildYear: pr.buildYear,
    documentStatus: pr.documentStatus,
    docLabel: DOCUMENT_STATUS[pr.documentStatus] ?? pr.documentStatus,
    salePrice: pr.salePrice,
    rahnAmount: pr.rahnAmount,
    rentAmount: pr.rentAmount,
    negotiable: pr.negotiable,
    isFeatured: pr.isFeatured,
    viewCount: pr.viewCount,
    publishedAt: pr.publishedAt,
    updatedAt: pr.updatedAt,
    createdAt: pr.createdAt,
    image: pr.images?.[0]?.url ?? null,
    imageCount: pr.images?.length ?? 0,
    amenities: (pr.amenities ?? []).slice(0, 6).map((a) => a.amenity),
    lat: pr.lat,
    lng: pr.lng,
    contactPreference: pr.contactPreference,
    ownerName: pr.agent?.fullName ?? pr.host?.fullName ?? null,
    verified: !!(pr.agent?.isHostVerified || pr.host?.isHostVerified),
  };
}
