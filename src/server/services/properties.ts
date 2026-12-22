import { db } from "@/lib/db";
import { isRegionWithinSelectedCity } from "@/lib/region-location";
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
import { triggerListingPublished, triggerListingUpdated, triggerPriceDrop } from "@/lib/retargeting/notification-service";
import { computeListingScore } from "@/lib/listingScore";
import { validateBoundaryPolygon } from "@/lib/geo/geojson";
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

// ──────────────────────────── Detail ────────────────────────────

export async function propertyDetail(
  idOrSlug: string,
  viewer?: SafeUser | null,
  opts?: { countView?: boolean }
) {
  await lazyExpire();
  let prop = (await db.property.findUnique({
    where: { id: idOrSlug },
    include: {
      city: { include: { province: true } },
      area: true,
      region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true, parentId: true } },
      images: { orderBy: { sort: "asc" } },
      amenities: { include: { amenity: true } },
      host: { select: { id: true, fullName: true, phone: true, isHostVerified: true, createdAt: true } },
      agent: {
        select: { id: true, fullName: true, phone: true, isHostVerified: true, createdAt: true, agentProfile: { select: { agencyName: true, bio: true, photoUrl: true } } },
      },
    },
  })) as unknown as (PropertyRow & {
    slug?: string | null;
    host: { id: string; fullName: string | null; phone: string; isHostVerified: boolean; createdAt: Date };
    agent: { id: string; fullName: string | null; phone: string; isHostVerified: boolean; createdAt: Date; agentProfile: { agencyName: string | null; bio: string | null; photoUrl: string | null } | null } | null;
  }) | null;

  // slug fallback: clean URLs like /property/villa-tehran-300m-vs3i82je
  if (!prop && /^[a-z0-9-]+$/.test(idOrSlug)) {
    prop = (await db.property.findUnique({
      where: { slug: idOrSlug },
      include: {
        city: { include: { province: true } },
        area: true,
        region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true, parentId: true } },
        images: { orderBy: { sort: "asc" } },
        amenities: { include: { amenity: true } },
        host: { select: { id: true, fullName: true, phone: true, isHostVerified: true, createdAt: true } },
        agent: {
          select: { id: true, fullName: true, phone: true, isHostVerified: true, createdAt: true, agentProfile: { select: { agencyName: true, bio: true, photoUrl: true } } },
        },
      },
    })) as unknown as typeof prop;
  }
  if (!prop) throw notFound("آگهی یافت نشد");

  // lazy slug backfill for listings created before the SEO upgrade
  if (!prop.slug) {
    try {
      prop.slug = await assignSlug(buildSlug(prop), prop.id);
      await db.property.update({ where: { id: prop.id }, data: { slug: prop.slug } });
    } catch { /* non-fatal */ }
  }

  const isOwnerOrAdmin = viewer && (viewer.id === prop.hostId || viewer.id === prop.agentId || isAdmin(viewer));
  if (!PUBLIC_STATUSES.includes(prop.status) && !isOwnerOrAdmin) throw notFound("این آگهی در دسترس نیست");

  // record a real view (dedupe per viewer+day is handled by /api/track; SSR renders skip counting)
  if (opts?.countView !== false && !isOwnerOrAdmin && viewer?.id !== prop.hostId) {
    await db.property.update({ where: { id: prop.id }, data: { viewCount: { increment: 1 } } }).catch(() => {});
  }

  const favorited = viewer
    ? !!(await db.favorite.findUnique({ where: { userId_propertyId: { userId: viewer.id, propertyId: prop.id } } }))
    : false;

  // "listing.showPhone" setting: when disabled, the official support number is
  // shown instead of the poster's personal phone (privacy mode)
  const showPhone = (await getSetting("listing.showPhone")) !== "false";
  const supportPhone = (await getSetting("site.supportPhone")) ?? "09356966365";

  // similar listings: prefer the same region (region-ID link), then same type anywhere
  const similarRegionIds = prop.regionId ? await regionWithDescendantsIds(prop.regionId) : [];
  const similar = await db.property.findMany({
    where: {
      id: { not: prop.id },
      status: "PUBLISHED",
      OR: [
        { type: prop.type },
        ...(similarRegionIds.length ? [{ regionId: { in: similarRegionIds } }] : []),
        ...(prop.cityId ? [{ cityId: prop.cityId }] : []),
      ],
      transactionType: prop.transactionType,
    },
    include: {
      city: { include: { province: true } },
      region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true } },
      images: { orderBy: { sort: "asc" }, take: 1 },
      host: { select: { isHostVerified: true } },
    },
    orderBy: [{ isFeatured: "desc" }, { viewCount: "desc" }],
    take: 6,
  });

  const videos = parseStoredPropertyVideos(prop.videoUrl, prop.videoPosterUrl);
  const detail = {
    ...mapCard(prop as unknown as PropertyRow),
    description: prop.description,
    floors: prop.floors,
    paymentTerms: prop.paymentTerms,
    amenitiesExtra: prop.amenitiesExtra ? prop.amenitiesExtra.split(",").map((s) => s.trim()).filter(Boolean) : [],
    videoUrl: videos[0]?.url ?? null,
    videoPosterUrl: videos[0]?.posterUrl ?? null,
    videos,
    tourUrl: prop.tourUrl,
    status: prop.status,
    rejectionReason: prop.rejectionReason,
    expiresAt: prop.expiresAt,
    allAmenities: prop.amenities.map((a) => a.amenity),
    images: prop.images.map((i) => i.url),
    // Persian alt texts (AI Growth Engine suggestions, admin approved);
    // empty strings fall back to the title-based alt in ImageGallery.
    imageAlts: prop.images.map((i) => (i as { alt?: string }).alt ?? ""),
    // Approximate boundary (map platform): a user-drawn sketch, public display
    // is fine — it is explicitly NOT a cadastral/official boundary.
    boundaryGeoJson: (prop as unknown as { boundaryGeoJson?: string | null }).boundaryGeoJson ?? null,
    boundaryAreaM2: (prop as unknown as { boundaryAreaM2?: number | null }).boundaryAreaM2 ?? null,
    // Trust panel: real verification rows only (expired badges are reported as expired)
    trust: await trustSummary(prop.id),
    // Raw contact fields are returned only to admins so admin edits never replace
    // the owner's contact details with the administrator's own profile values.
    ...(viewer && isAdmin(viewer)
      ? { adminEditableContactName: prop.contactName, adminEditableContactPhone: prop.contactPhone }
      : {}),
    // contact info: phone revealed only when preference allows CALL/BOTH; message allowed when MESSAGE/BOTH
    owner: prop.agent
      ? {
          kind: "AGENT" as const,
          id: prop.agent.id,
          name: prop.agent.fullName ?? "مشاور ویلاسنتو",
          phone: showPhone ? (prop.contactPhone ?? prop.agent.phone) : supportPhone,
          verified: prop.agent.isHostVerified,
          agency: prop.agent.agentProfile?.agencyName ?? null,
          bio: prop.agent.agentProfile?.bio ?? null,
          photo: prop.agent.agentProfile?.photoUrl ?? null,
          since: prop.agent.createdAt,
        }
      : {
          kind: "OWNER" as const,
          id: prop.host.id,
          name: prop.contactName ?? prop.host.fullName ?? "مالک",
          phone: showPhone ? (prop.contactPhone ?? prop.host.phone) : supportPhone,
          verified: prop.host.isHostVerified,
          agency: null,
          bio: null,
          photo: null,
          since: prop.host.createdAt,
        },
    similar: similar.map((s) => ({
      id: s.id, slug: s.slug, code: s.code, title: s.title, type: s.type, transactionType: s.transactionType,
      city: s.city?.name ?? s.region?.name ?? "", salePrice: s.salePrice, rahnAmount: s.rahnAmount, rentAmount: s.rentAmount,
      bedrooms: s.bedrooms, landArea: s.landArea, buildArea: s.buildArea,
      image: s.images[0]?.url ?? null,
    })),
    favorited,
    hostId: prop.hostId,
    agentId: prop.agentId,
  };
  return detail;
}

// ──────────────────────────── CRUD (owner / agent) ────────────────────────────

export type ListingInput = {
  title?: string;
  type?: string;
  transactionType?: string;
  description?: string;
  cityId?: string;
  areaId?: string;
  regionId?: string;
  provinceRegionId?: string;
  cityRegionId?: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
  /** serialized GeoJSON Polygon — approximate boundary; validated server-side */
  boundaryGeoJson?: string | null;
  landArea?: number;
  buildArea?: number;
  bedrooms?: number;
  bathrooms?: number;
  floors?: number;
  buildYear?: number;
  documentStatus?: string;
  amenitiesExtra?: string;
  salePrice?: number;
  rahnAmount?: number;
  rentAmount?: number;
  negotiable?: boolean;
  paymentTerms?: string;
  videoUrl?: string;
  videoPosterUrl?: string;
  videos?: PropertyVideo[];
  tourUrl?: string;
  contactName?: string;
  contactPhone?: string;
  contactPreference?: string;
  images?: string[];
  amenityKeys?: string[];
  submit?: boolean; // true → send to review (PENDING)
  draft?: boolean; // save as draft (default on create without submit)
};

function validateCoordinatePair(lat: number | null | undefined, lng: number | null | undefined) {
  if ((lat == null) !== (lng == null)) {
    throw badRequest("برای ثبت موقعیت مکانی، طول و عرض جغرافیایی باید با هم ثبت شوند");
  }
  if (lat != null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
    throw badRequest("عرض جغرافیایی معتبر نیست");
  }
  if (lng != null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
    throw badRequest("طول جغرافیایی معتبر نیست");
  }
}

function validateListing(input: ListingInput, forSubmit: boolean) {
  if (forSubmit) {
    if (!input.title?.trim() || input.title.trim().length < 8) throw badRequest("عنوان آگهی باید حداقل ۸ نویسه باشد");
    if (!input.cityId && !input.cityRegionId && !input.regionId) throw badRequest("منطقه یا شهر را انتخاب کنید");
    if (!input.transactionType || !(input.transactionType in TRANSACTION_TYPES)) throw badRequest("نوع معامله را انتخاب کنید");
    if (!input.type || !(input.type in PROPERTY_TYPES)) throw badRequest("نوع ملک را انتخاب کنید");
    if (!input.images?.length) throw badRequest("حداقل یک تصویر برای انتشار آگهی لازم است");
    if (input.transactionType === "SALE" && !input.salePrice) throw badRequest("قیمت فروش را وارد کنید");
    if ((input.transactionType === "RAHN" || input.transactionType === "RAHN_RENT") && !input.rahnAmount) throw badRequest("مبلغ رهن را وارد کنید");
    if ((input.transactionType === "RENT" || input.transactionType === "RAHN_RENT") && !input.rentAmount) throw badRequest("مبلغ اجاره ماهانه را وارد کنید");
    if (!input.description?.trim() || input.description.trim().length < 30) throw badRequest("توضیحات آگهی باید حداقل ۳۰ نویسه باشد");
  }
}

/** Validate region/city/area links server-side (no trusting client ids) */
async function resolveLocation(input: ListingInput) {
  const selectedRegion = input.regionId
    ? await db.region.findFirst({
        where: { OR: [{ id: input.regionId }, { nameEn: input.regionId }], isActive: true },
        select: { id: true, name: true, legacyCityId: true, parentId: true, provinceId: true, type: true },
      })
    : null;
  if (input.regionId && !selectedRegion) throw badRequest("منطقه انتخابی نامعتبر است");

  const cityRegion = input.cityRegionId
    ? await db.region.findFirst({
        where: { id: input.cityRegionId, type: "CITY", isActive: true },
        select: { id: true, name: true, legacyCityId: true, parentId: true, provinceId: true, type: true },
      })
    : null;
  if (input.cityRegionId && !cityRegion) throw badRequest("شهر انتخابی در ساختار مناطق معتبر نیست");

  const provinceRegion = input.provinceRegionId
    ? await db.region.findFirst({
        where: { id: input.provinceRegionId, type: "PROVINCE", isActive: true },
        select: { id: true, name: true },
      })
    : null;
  if (input.provinceRegionId && !provinceRegion) throw badRequest("استان انتخابی در ساختار مناطق معتبر نیست");

  const anchor = selectedRegion ?? cityRegion;
  const path: { id: string; name: string; legacyCityId: string | null; parentId: string | null; provinceId: string | null; type: string }[] = [];
  let cursor = anchor;
  for (let depth = 0; cursor && depth < 12; depth++) {
    path.push(cursor);
    cursor = cursor.parentId
      ? await db.region.findFirst({
          where: { id: cursor.parentId, isActive: true },
          select: { id: true, name: true, legacyCityId: true, parentId: true, provinceId: true, type: true },
        })
      : null;
  }

  if (selectedRegion && cityRegion && !isRegionWithinSelectedCity(path, cityRegion)) {
    throw badRequest("منطقه انتخاب‌شده به شهر انتخاب‌شده متصل نیست");
  }
  if (provinceRegion && anchor) {
    const linkedProvince = path.some((item) => item.id === provinceRegion.id) || anchor.provinceId === provinceRegion.id;
    if (!linkedProvince) throw badRequest("شهر یا منطقه انتخاب‌شده متعلق به استان انتخاب‌شده نیست");
  }
  if (cityRegion && provinceRegion) {
    const cityPath: { id: string; parentId: string | null; provinceId: string | null }[] = [];
    let cityCursor: { id: string; parentId: string | null; provinceId: string | null } | null = cityRegion;
    for (let depth = 0; cityCursor && depth < 12; depth++) {
      cityPath.push(cityCursor);
      cityCursor = cityCursor.parentId
        ? await db.region.findFirst({
            where: { id: cityCursor.parentId, isActive: true },
            select: { id: true, parentId: true, provinceId: true },
          })
        : null;
    }
    const cityBelongsToProvince = cityPath.some((item) => item.id === provinceRegion.id)
      || cityRegion.provinceId === provinceRegion.id;
    if (!cityBelongsToProvince) throw badRequest("شهر انتخاب‌شده متعلق به استان انتخاب‌شده نیست");
  }

  const linkedLegacyCityIds = [...new Set(path.map((item) => item.legacyCityId).filter((value): value is string => Boolean(value)))];
  let cityId: string | null = input.cityId || linkedLegacyCityIds[0] || null;
  if (input.cityId && linkedLegacyCityIds.length && !linkedLegacyCityIds.includes(input.cityId)) {
    throw badRequest("شهر انتخاب‌شده با منطقه انتخابی هم‌خوانی ندارد");
  }

  const hasRealCityInPath = Boolean(cityRegion) || path.some((item) => item.type === "CITY");
  const pathProvince = path.find((item) => item.type === "PROVINCE");

  if (cityId) {
    const city = await db.city.findUnique({
      where: { id: cityId },
      select: { id: true, province: { select: { name: true } } },
    });
    if (!city) throw badRequest("شهر نامعتبر است");
    if (provinceRegion && normalizeLocationName(city.province.name) !== normalizeLocationName(provinceRegion.name)) {
      throw badRequest("استان شهر انتخاب‌شده با استان منطقه هم‌خوانی ندارد");
    }
    if (pathProvince && normalizeLocationName(city.province.name) !== normalizeLocationName(pathProvince.name)) {
      throw badRequest("منطقه انتخاب‌شده در استان دیگری قرار دارد");
    }
    if (selectedRegion && !hasRealCityInPath && !linkedLegacyCityIds.includes(cityId)) {
      throw badRequest("منطقه انتخاب‌شده به شهر انتخابی متصل نیست");
    }
  }

  if (input.areaId) {
    const area = await db.area.findUnique({ where: { id: input.areaId } });
    if (!area) throw badRequest("منطقه (Area) نامعتبر است");
    if (!cityId || area.cityId !== cityId) throw badRequest("منطقه انتخابی با شهر همخوانی ندارد");
  }

  if (!cityId && !hasRealCityInPath) throw badRequest("انتخاب شهر از ساختار واقعی مناطق الزامی است");
  return { regionId: selectedRegion?.id ?? cityRegion?.id ?? null, cityId };
}

function normalizeLocationName(value: string) {
  return value
    .replace(/^استان\s*/, "")
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa");
}

export async function createProperty(user: SafeUser, input: ListingInput) {
  const forSubmit = !!input.submit;
  validateListing(input, forSubmit);
  validateCoordinatePair(input.lat, input.lng);
  // moderation can be disabled by the admin (listing.requireApproval=false):
  // submitted listings then go live immediately
  const autoPublish = forSubmit && (await getSetting("listing.requireApproval")) === "false";
  const location = await resolveLocation(input);
  // Approximate boundary (optional): validate + normalize + compute the
  // geodesic area SERVER-SIDE; the client-provided area is never trusted.
  let boundaryFields: { boundaryGeoJson: string | null; boundaryAreaM2: number | null } = { boundaryGeoJson: null, boundaryAreaM2: null };
  if (input.boundaryGeoJson != null && input.boundaryGeoJson !== "") {
    const boundaryResult = validateBoundaryPolygon(input.boundaryGeoJson);
    if (!boundaryResult.ok) throw badRequest(boundaryResult.error);
    boundaryFields = {
      boundaryGeoJson: JSON.stringify({ type: "Polygon", coordinates: [boundaryResult.polygon.ring, ...boundaryResult.polygon.holes] }),
      boundaryAreaM2: boundaryResult.polygon.areaM2,
    };
  }
  const storedVideoFields = input.videos !== undefined
    ? serializePropertyVideos(input.videos)
    : { videoUrl: input.videoUrl ?? null, videoPosterUrl: input.videoPosterUrl ?? null };
  if (input.transactionType && !(input.transactionType in TRANSACTION_TYPES)) throw badRequest("نوع معامله نامعتبر است");
  if (input.type && !(input.type in PROPERTY_TYPES)) throw badRequest("نوع ملک نامعتبر است");

  const prop = await db.property.create({
    data: {
      code: genCode(),
      hostId: user.id,
      title: input.title?.trim() ?? "آگهی بدون عنوان",
      type: input.type && input.type in PROPERTY_TYPES ? input.type : "VILLA",
      transactionType: input.transactionType && input.transactionType in TRANSACTION_TYPES ? input.transactionType : "SALE",
      description: input.description ?? "",
      cityId: location.cityId,
      areaId: input.areaId || null,
      regionId: location.regionId,
      address: input.address ?? "",
      lat: input.lat ?? null, lng: input.lng ?? null,
      ...boundaryFields,
      landArea: input.landArea, buildArea: input.buildArea,
      bedrooms: input.bedrooms ?? 0,
      bathrooms: input.bathrooms ?? 1,
      floors: input.floors ?? 1,
      buildYear: input.buildYear,
      documentStatus: input.documentStatus && input.documentStatus in DOCUMENT_STATUS ? input.documentStatus : "MALIKI",
      amenitiesExtra: input.amenitiesExtra ?? "",
      salePrice: input.salePrice ?? null,
      rahnAmount: input.rahnAmount ?? null,
      rentAmount: input.rentAmount ?? null,
      negotiable: !!input.negotiable,
      paymentTerms: input.paymentTerms ?? null,
      ...storedVideoFields,
      tourUrl: input.tourUrl ?? null,
      contactName: input.contactName ?? user.fullName ?? null,
      contactPhone: input.contactPhone ?? user.phone,
      contactPreference: input.contactPreference && input.contactPreference in CONTACT_PREFS ? input.contactPreference : "BOTH",
      status: autoPublish ? "PUBLISHED" : forSubmit ? "PENDING" : "DRAFT",
      ...(autoPublish
        ? { publishedAt: new Date(), expiresAt: new Date(Date.now() + ((await getSettingNumber("listing.validityDays", 60)) || 60) * 86400000) }
        : {}),
      images: {
        create: (input.images ?? []).slice(0, 12).map((url, i) => ({ url, sort: i })),
      },
      ...(input.amenityKeys?.length
        ? {
            amenities: {
              create: (await db.amenity.findMany({ where: { key: { in: input.amenityKeys } } })).map((a) => ({ amenityId: a.id })),
            },
          }
        : {}),
    },
  });

  // SEO-friendly slug (type + location + size + code)
  try {
    const areaRow = input.areaId ? await db.area.findUnique({ where: { id: input.areaId } }) : null;
    const regionRow = location.regionId ? await db.region.findUnique({ where: { id: location.regionId }, select: { nameEn: true } }) : null;
    const cityRow = location.cityId ? await db.city.findUnique({ where: { id: location.cityId }, select: { name: true } }) : null;
    const slug = await assignSlug(
      buildSlug({
        type: prop.type, code: prop.code, landArea: prop.landArea, buildArea: prop.buildArea,
        city: cityRow ? { name: cityRow.name } : null, area: areaRow ? { name: areaRow.name } : null,
        region: regionRow ? { nameEn: regionRow.nameEn } : null,
      }),
      prop.id
    );
    await db.property.update({ where: { id: prop.id }, data: { slug } });
  } catch { /* non-fatal */ }

  // A user who posts a listing becomes OWNER
  if (user.role === "CUSTOMER") {
    await db.user.update({ where: { id: user.id }, data: { role: "OWNER" } });
  }

  await audit({ actorId: user.id, action: forSubmit ? "LISTING_SUBMIT" : "LISTING_DRAFT", entity: "Property", entityId: prop.id, meta: { title: prop.title, code: prop.code } });

  // Smart Retargeting: listings that publish instantly (requireApproval off)
  // trigger region/saved-search notifications here; admin-moderated publishes
  // fire the same trigger from admin.setListingStatus.
  if (autoPublish && prop.status === "PUBLISHED") {
    void triggerListingPublished({
      id: prop.id, code: prop.code, title: prop.title,
      regionId: prop.regionId, cityId: prop.cityId,
      transactionType: prop.transactionType, type: prop.type,
    }).catch(() => {});
  }

  // Messenger bots: listing created (fire-and-forget).
  void notifyEvent({
    eventKey: forSubmit ? "LISTING_SUBMITTED" : "LISTING_CREATED",
    payload: {
      id: prop.id, title: prop.title, code: prop.code, type: prop.type,
      transactionType: prop.transactionType, salePrice: prop.salePrice,
      rahnAmount: prop.rahnAmount, rentAmount: prop.rentAmount,
      cityName: location.cityId ? (await db.city.findUnique({ where: { id: location.cityId }, select: { name: true } }))?.name ?? null : null,
      hostName: user.fullName,
    },
    dedupeKey: `${forSubmit ? "LISTING_SUBMITTED" : "LISTING_CREATED"}:${prop.id}`,
  });

  if (forSubmit && (await getSetting("notify.adminNewListing")) !== "false") {
    const admins = await db.user.findMany({ where: { role: { in: AMIN_ROLES } }, select: { id: true } });
    if (admins.length) {
      await db.notification.createMany({
        data: admins.map((a) => ({
          userId: a.id, type: "LISTING",
          title: "آگهی جدید در انتظار بررسی",
          body: `آگهی «${prop.title}» ثبت شد و در انتظار تأیید است.`,
          link: "#/admin/listings?status=PENDING",
        })),
      });
    }
  }
  return prop;
}

async function assertOwnership(user: SafeUser, propertyId: string) {
  const prop = await db.property.findUnique({ where: { id: propertyId } });
  if (!prop) throw notFound("آگهی یافت نشد");
  if (prop.hostId !== user.id && prop.agentId !== user.id && !isAdmin(user)) throw forbidden();
  return prop;
}

export async function updateProperty(user: SafeUser, id: string, input: ListingInput) {
  const existing = await assertOwnership(user, id);
  const adminEdit = isAdmin(user);
  const forSubmit = !!input.submit;
  // Published ads are edited in place (without resubmission), but their required
  // publication fields must remain valid on the server as well as in the UI.
  if (forSubmit || existing.status === "PUBLISHED") validateListing(input, true);

  const data: Record<string, unknown> = {};
  const strFields = ["title", "description", "address", "type", "transactionType", "documentStatus", "amenitiesExtra", "paymentTerms", "tourUrl", "contactName", "contactPhone", "contactPreference"] as const;
  for (const f of strFields) if (input[f] != null) (data as Record<string, unknown>)[f] = input[f];
  if (input.contactName !== undefined) data.contactName = input.contactName.trim() || null;
  if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone.trim() || null;
  if (input.videos !== undefined) {
    Object.assign(data, serializePropertyVideos(input.videos));
  } else {
    if (input.videoUrl !== undefined) data.videoUrl = input.videoUrl || null;
    if (input.videoPosterUrl !== undefined) data.videoPosterUrl = input.videoPosterUrl || null;
  }
  const numFields = ["bedrooms", "bathrooms", "floors", "landArea", "buildArea", "buildYear"] as const;
  for (const f of numFields) if (input[f] != null) (data as Record<string, unknown>)[f] = input[f];
  const moneyFields = ["salePrice", "rahnAmount", "rentAmount"] as const;
  for (const f of moneyFields) if (input[f] !== undefined) (data as Record<string, unknown>)[f] = input[f];
  const nextLat = input.lat !== undefined ? input.lat : existing.lat;
  const nextLng = input.lng !== undefined ? input.lng : existing.lng;
  validateCoordinatePair(nextLat, nextLng);
  if (input.lat !== undefined || input.lng !== undefined) {
    data.lat = nextLat;
    data.lng = nextLng;
  }
  if (input.boundaryGeoJson !== undefined) {
    if (input.boundaryGeoJson === null || input.boundaryGeoJson === "") {
      data.boundaryGeoJson = null;
      data.boundaryAreaM2 = null;
    } else {
      const boundaryResult = validateBoundaryPolygon(input.boundaryGeoJson);
      if (!boundaryResult.ok) throw badRequest(boundaryResult.error);
      data.boundaryGeoJson = JSON.stringify({ type: "Polygon", coordinates: [boundaryResult.polygon.ring, ...boundaryResult.polygon.holes] });
      data.boundaryAreaM2 = boundaryResult.polygon.areaM2;
    }
  }
  if (input.negotiable != null) data.negotiable = input.negotiable;
  // location update: server-side validation for region/city (IDOR-safe)
  const locationHierarchyChanged =
    input.provinceRegionId !== undefined || input.cityRegionId !== undefined;
  if (
    input.regionId !== undefined ||
    input.cityId !== undefined ||
    input.areaId !== undefined ||
    locationHierarchyChanged
  ) {
    const current = await db.property.findUnique({
      where: { id },
      select: { cityId: true, regionId: true, areaId: true },
    });
    const merged: ListingInput = {
      // A hierarchy change invalidates the previous region/area unless the
      // client explicitly sends a replacement. This prevents a prior region
      // from another city remaining attached after the user changes the city.
      regionId: input.regionId !== undefined
        ? (input.regionId || undefined)
        : locationHierarchyChanged ? undefined : (current?.regionId ?? undefined),
      cityId: input.cityId !== undefined
        ? (input.cityId || undefined)
        : locationHierarchyChanged ? undefined : (current?.cityId ?? undefined),
      areaId: input.areaId !== undefined
        ? (input.areaId || undefined)
        : locationHierarchyChanged ? undefined : (current?.areaId ?? undefined),
      provinceRegionId: input.provinceRegionId || undefined,
      cityRegionId: input.cityRegionId || undefined,
    };
    const location = await resolveLocation(merged);
    data.regionId = location.regionId;
    data.cityId = location.cityId;
    if (input.areaId !== undefined || locationHierarchyChanged) data.areaId = merged.areaId ?? null;
  }
  if (input.type && !(input.type in PROPERTY_TYPES)) throw badRequest("نوع ملک نامعتبر است");
  if (input.transactionType && !(input.transactionType in TRANSACTION_TYPES)) throw badRequest("نوع معامله نامعتبر است");

  if (forSubmit) {
    const prop0 = await db.property.findUnique({ where: { id } });
    if (prop0 && prop0.status === "PUBLISHED") throw badRequest("این آگهی منتشرشده است؛ ابتدا آن را از انتشار خارج کنید");
    data.status = "PENDING";
    data.rejectionReason = null;
  }

  const updated = await db.property.update({ where: { id }, data });

  if (input.images) {
    await db.propertyImage.deleteMany({ where: { propertyId: id } });
    await db.propertyImage.createMany({
      data: input.images.slice(0, 12).map((url, i) => ({ propertyId: id, url, sort: i })),
    });
  }
  if (input.amenityKeys) {
    await db.propertyAmenity.deleteMany({ where: { propertyId: id } });
    const list = await db.amenity.findMany({ where: { key: { in: input.amenityKeys } } });
    if (list.length) {
      await db.propertyAmenity.createMany({ data: list.map((a) => ({ propertyId: id, amenityId: a.id })) });
    }
  }

  await audit({
    actorId: user.id,
    action: adminEdit ? "LISTING_ADMIN_UPDATE" : forSubmit ? "LISTING_RESUBMIT" : "LISTING_UPDATE",
    entity: "Property",
    entityId: id,
    meta: adminEdit ? { status: existing.status, changedBy: user.role } : undefined,
  });

  // Messenger bots: listing edited / resubmitted for approval.
  void notifyEvent({
    eventKey: forSubmit ? "LISTING_SUBMITTED" : "LISTING_EDITED",
    payload: {
      id: updated.id, title: updated.title, code: updated.code, type: updated.type,
      transactionType: updated.transactionType, salePrice: updated.salePrice,
      rahnAmount: updated.rahnAmount, rentAmount: updated.rentAmount,
      hostName: user.fullName,
    },
    dedupeKey: `${forSubmit ? "LISTING_SUBMITTED" : "LISTING_EDITED"}:${id}:${Date.now()}`,
  });

  // Smart Retargeting: price-drop alert to favoriters (scenario ②) and
  // listing-update notice (scenario ⑤) for published listings only.
  if (existing.status === "PUBLISHED" && updated.status === "PUBLISHED" && !forSubmit) {
    void (async () => {
      try {
        const moneyFields = ["salePrice", "rahnAmount", "rentAmount"] as const;
        const dropped = moneyFields.some((f) => {
          const before = existing[f];
          const after = updated[f];
          return typeof before === "number" && typeof after === "number" && after < before;
        });
        if (dropped) {
          const priceLabel = updated.transactionType === "SALE"
            ? `${updated.salePrice?.toLocaleString("fa-IR") ?? ""} تومان`
            : `${updated.rahnAmount?.toLocaleString("fa-IR") ?? ""} رهن / ${updated.rentAmount?.toLocaleString("fa-IR") ?? ""} اجاره`;
          await triggerPriceDrop({
            id: updated.id, code: updated.code, title: updated.title, priceLabel,
          });
        } else if (moneyFields.some((f) => input[f] !== undefined)) {
          await triggerListingUpdated({ id: updated.id, code: updated.code, title: updated.title });
        }
      } catch { /* retargeting must never break the update flow */ }
    })();
  }

  // Keep the listing owner informed when an administrator corrects their ad.
  // A published listing opens publicly; a moderated listing opens the owner's
  // listing workspace, where its current status and details are available.
  if (adminEdit && (await getSetting("notify.listingStatus")) !== "false") {
    try {
      await db.notification.create({
        data: {
          userId: existing.hostId,
          type: "LISTING",
          title: "آگهی شما توسط مدیریت اصلاح شد",
          body: `اطلاعات آگهی «${updated.title}» توسط تیم ویلاسنتو ویرایش شد.`,
          link: existing.status === "PUBLISHED"
            ? `#/property/${updated.slug ?? id}`
            : "#/account/listings",
        },
      });
    } catch (error) {
      console.error("[NOTIFY_FAILED] admin listing edit", error);
    }
  }

  return updated;
}

export async function deleteProperty(user: SafeUser, id: string) {
  await assertOwnership(user, id);
  const prop = await db.property.findUnique({ where: { id } });
  if (prop?.status === "PUBLISHED" && !isAdmin(user)) {
    throw badRequest("آگهی منتشرشده ابتدا باید از انتشار خارج شود");
  }
  await db.property.delete({ where: { id } });
  await audit({ actorId: user.id, action: "LISTING_DELETE", entity: "Property", entityId: id });
  return { ok: true };
}

export async function submitProperty(user: SafeUser, id: string) {
  await assertOwnership(user, id);
  const prop = await db.property.findUnique({ where: { id }, include: { images: true } });
  if (!prop) throw notFound();
  if (!(["DRAFT", "REJECTED", "APPROVED"].includes(prop.status))) throw badRequest("این آگهی در وضعیت قابل ارسال نیست");
  if (!prop.title || prop.title.length < 8) throw badRequest("عنوان آگهی باید حداقل ۸ نویسه باشد");
  if (!prop.description || prop.description.length < 30) throw badRequest("توضیحات آگهی باید حداقل ۳۰ نویسه باشد");
  if (!prop.images.length) throw badRequest("حداقل یک تصویر برای انتشار لازم است");
  const hasPrice = prop.salePrice || prop.rahnAmount || prop.rentAmount;
  if (!hasPrice) throw badRequest("اطلاعات مالی آگهی کامل نیست");
  await db.property.update({ where: { id }, data: { status: "PENDING", rejectionReason: null } });
  await audit({ actorId: user.id, action: "LISTING_SUBMIT", entity: "Property", entityId: id });
  void notifyEvent({
    eventKey: "LISTING_SUBMITTED",
    payload: {
      id: prop.id, title: prop.title, code: prop.code, type: prop.type,
      transactionType: prop.transactionType, salePrice: prop.salePrice,
      rahnAmount: prop.rahnAmount, rentAmount: prop.rentAmount,
      hostName: user.fullName,
    },
    dedupeKey: `LISTING_SUBMITTED:${id}:${Date.now()}`,
  });
  return { ok: true };
}

export async function extendProperty(user: SafeUser, id: string) {
  await assertOwnership(user, id);
  const prop = await db.property.findUnique({ where: { id } });
  if (!prop) throw notFound();
  if (prop.status !== "EXPIRED" && !(prop.status === "PUBLISHED" && prop.expiresAt && new Date(prop.expiresAt).getTime() - Date.now() < 7 * 86400000)) {
    throw badRequest("تمدید فقط برای آگهی‌های منقضی یا نزدیک به انقضا امکان دارد");
  }
  const days = await getSettingNumber("listing.validityDays", 60);
  await db.property.update({
    where: { id },
    data: { status: "PUBLISHED", expiresAt: new Date(Date.now() + days * 86400000) },
  });
  await audit({ actorId: user.id, action: "LISTING_EXTEND", entity: "Property", entityId: id, meta: { days } });
  return { ok: true, expiresAt: new Date(Date.now() + days * 86400000) };
}

export async function myProperties(user: SafeUser) {
  await lazyExpire();
  const props = await db.property.findMany({
    where: { OR: [{ hostId: user.id }, { agentId: user.id }] },
    include: {
      city: { include: { province: true } },
      region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true } },
      images: { orderBy: { sort: "asc" }, take: 1 },
      amenities: { select: { amenityId: true } },
      _count: { select: { visitRequests: true, favorites: true, images: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const ids = props.map((p) => p.id);
  const contactMap = new Map<string, number>();
  if (ids.length) {
    const clicks = await db.propertyView.groupBy({
      by: ["propertyId"],
      where: { propertyId: { in: ids }, kind: "CONTACT" },
      _count: { _all: true },
    });
    for (const c of clicks) contactMap.set(c.propertyId, c._count._all);
  }
  const verRows = ids.length
    ? await db.propertyVerification.findMany({
        where: { propertyId: { in: ids } },
        select: { propertyId: true, kind: true, status: true, expiresAt: true },
      })
    : [];
  const verByProperty = new Map<string, { kind: string; status: string; expiresAt: Date | null }[]>();
  for (const v of verRows) {
    const arr = verByProperty.get(v.propertyId) ?? [];
    arr.push({ kind: v.kind, status: v.status, expiresAt: v.expiresAt });
    verByProperty.set(v.propertyId, arr);
  }
  const now = Date.now();

  return props.map((p) => ({
    contactClicks: contactMap.get(p.id) ?? 0,
    verifiedKinds: (verByProperty.get(p.id) ?? [])
      .filter((v) => v.status === "VERIFIED" && (!v.expiresAt || v.expiresAt.getTime() > now))
      .map((v) => VERIFICATION_KINDS[v.kind] ?? v.kind),
    pendingVerifications: (verByProperty.get(p.id) ?? []).filter((v) => v.status === "PENDING").length,
    score: computeListingScore({
      title: p.title,
      description: p.description,
      imageCount: p._count.images,
      hasVideo: !!p.videoUrl,
      hasTour: !!p.tourUrl,
      lat: p.lat, lng: p.lng,
      landArea: p.landArea, buildArea: p.buildArea,
      bedrooms: p.bedrooms, bathrooms: p.bathrooms,
      buildYear: p.buildYear,
      documentStatus: p.documentStatus,
      transactionType: p.transactionType,
      salePrice: p.salePrice, rahnAmount: p.rahnAmount, rentAmount: p.rentAmount,
      amenityCount: p.amenities.length,
      amenitiesExtra: p.amenitiesExtra,
      contactName: p.contactName, contactPhone: p.contactPhone,
      hasLocation: !!(p.cityId || p.regionId),
    }),
    id: p.id, code: p.code, title: p.title,
    type: p.type, typeLabel: PROPERTY_TYPES[p.type] ?? p.type,
    transactionType: p.transactionType, ttLabel: TRANSACTION_TYPES[p.transactionType] ?? p.transactionType,
    city: p.city?.name ?? p.region?.name ?? null, province: p.city?.province?.name ?? null,
    status: p.status, statusLabel: LISTING_STATUS[p.status] ?? p.status,
    rejectionReason: p.rejectionReason,
    salePrice: p.salePrice, rahnAmount: p.rahnAmount, rentAmount: p.rentAmount,
    landArea: p.landArea, buildArea: p.buildArea, bedrooms: p.bedrooms,
    viewCount: p.viewCount, isFeatured: p.isFeatured,
    image: p.images[0]?.url ?? null,
    visitsCount: p._count.visitRequests,
    favoritesCount: p._count.favorites,
    publishedAt: p.publishedAt,
    expiresAt: p.expiresAt,
    createdAt: p.createdAt,
  }));
}

/** CSV export of the logged-in owner/agent listings (same data as myProperties). */
export async function exportMyPropertiesCsv(user: SafeUser): Promise<{ filename: string; csv: string }> {
  const items = await myProperties(user);
  const headers = {
    code: "کد", title: "عنوان", type: "نوع ملک", transactionType: "نوع معامله",
    city: "شهر/منطقه", province: "استان", status: "وضعیت",
    salePrice: "قیمت فروش", rahn: "رهن", rent: "اجاره",
    landArea: "متراژ زمین", buildArea: "متراژ بنا", bedrooms: "خواب",
    views: "بازدید", contactClicks: "کلیک تماس", favorites: "علاقه‌مندی",
    visits: "درخواست بازدید", score: "امتیاز تکمیل", verified: "تأییدهای فعال",
    publishedAt: "تاریخ انتشار", expiresAt: "تاریخ انقضا",
  };
  const escape = (v: unknown): string => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const faDate = (d: Date | string | null): string => (d ? new Date(d).toISOString().slice(0, 10) : "");
  const lines = [Object.values(headers).join(",")];
  for (const it of items) {
    lines.push([
      it.code, it.title, it.typeLabel, it.ttLabel,
      it.city ?? "", it.province ?? "", it.statusLabel,
      it.salePrice ?? "", it.rahnAmount ?? "", it.rentAmount ?? "",
      it.landArea ?? "", it.buildArea ?? "", it.bedrooms ?? "",
      it.viewCount, it.contactClicks, it.favoritesCount, it.visitsCount,
      it.score.score, it.verifiedKinds.join(" | "),
      faDate(it.publishedAt), faDate(it.expiresAt),
    ].map(escape).join(","));
  }
  return { filename: `my-listings-${todayStr()}.csv`, csv: "\uFEFF" + lines.join("\r\n") };
}

// ──────────────────────────── Report invalid listing ────────────────────────────

export async function reportListing(user: SafeUser | null, propertyId: string, body: { reason: string; detail?: string }) {
  const prop = await db.property.findUnique({ where: { id: propertyId } });
  if (!prop) throw notFound("آگهی یافت نشد");
  if (!body.reason?.trim()) throw badRequest("دلیل گزارش را انتخاب کنید");
  const userId = user?.id;
  if (!userId) throw badRequest("برای گزارش آگهی ابتدا وارد حساب شوید");
  const complaint = await db.complaint.create({
    data: {
      userId, type: "LISTING_REPORT", propertyId,
      subject: `گزارش آگهی ${prop.code}`,
      body: [body.reason, body.detail].filter(Boolean).join(" — "),
      status: "OPEN",
    },
  });
  await audit({ actorId: userId, action: "LISTING_REPORT", entity: "Property", entityId: propertyId, meta: { reason: body.reason } });
  void notifyEvent({
    eventKey: "LISTING_REPORTED",
    payload: { title: prop.title, code: prop.code, reason: body.reason, detail: body.detail ?? "" },
    dedupeKey: `LISTING_REPORTED:${complaint.id}`,
  });
  return complaint;
}

// ──────────────────────────── View tracking (called by /api/track) ────────────────────────────

export async function trackView(opts: {
  propertyId: string;
  userId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** VIEW (default) = page view and bumps viewCount; CONTACT = contact/phone/message click (own counter). */
  kind?: "VIEW" | "CONTACT";
}) {
  const kind = opts.kind === "CONTACT" ? "CONTACT" : "VIEW";
  const day = todayStr();
  const exists = await db.propertyView.findFirst({
    where: {
      propertyId: opts.propertyId, day, kind,
      OR: [{ userId: opts.userId ?? "___anon" }, { ip: opts.ip ?? "___noip" }],
    },
  });
  if (exists) return { counted: false };
  await db.$transaction([
    db.propertyView.create({
      data: {
        propertyId: opts.propertyId, userId: opts.userId ?? null,
        ip: opts.ip ?? null, userAgent: opts.userAgent ?? null, day, kind,
      },
    }),
    // only genuine page views feed viewCount; contact clicks have their own counter
    ...(kind === "VIEW"
      ? [db.property.update({ where: { id: opts.propertyId }, data: { viewCount: { increment: 1 } } })]
      : []),
  ]);
  return { counted: true, kind };
}

// ──────────────────────────── Expiry sweep (used by admin/cron) ────────────────────────────

export async function sweepExpiries() {
  const res = await db.property.updateMany({
    where: { status: "PUBLISHED", expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
  return { expired: res.count };
}

export { addDays };
