import { db } from "@/lib/db";
import { circleToBounds, distanceMeters } from "@/lib/maps/map-geometry";
import { badRequest, notFound } from "../http";
import { requireUser, type SafeUser } from "../session";
import { todayStr, addDays, nightsOf, isWeekend, isValidDateStr } from "../dates";
import { ACTIVE_STATUSES, BOOKING_STATUS, expireStaleHolds } from "./bookings";
import { regionWithDescendantsIds } from "./regions";
import { propertyTypeEn } from "@/lib/placeSlug";
import { parseStoredPropertyVideos } from "@/lib/propertyVideos";

// ───────────────────────── Domain constants ─────────────────────────

/** A property becomes a bookable "stay" once nightly pricing is set */
export const STAY_WHERE = { status: "PUBLISHED", transactionType: "STAY", basePrice: { gt: 0 } } as const;

export const STAY_TYPES: Record<string, string> = {
  VILLA: "ویلا",
  GARDEN_VILLA: "باغ‌ویلا",
  GARDEN: "باغ",
  HOUSE: "خانه ویلایی",
  APARTMENT: "آپارتمان",
};

export const STAY_SORTS = ["NEWEST", "PRICE_ASC", "PRICE_DESC", "RATING", "MOST_VIEWED"] as const;
export type StaySort = (typeof STAY_SORTS)[number];

export const CANCEL_POLICY_FA: Record<string, string> = {
  FLEXIBLE: "منعطف — لغو رایگان تا ۲۴ ساعت قبل از ورود",
  MODERATE: "متوسط — لغو رایگان تا ۵ روز قبل از ورود",
  STRICT: "سخت‌گیرانه — لغو با کسر ۵۰٪ تا ۷ روز قبل از ورود",
};

export const AMENITY_ICON_FALLBACK = "Check";

// ───────────────────────── Pricing helpers (mirror bookings.quoteStay) ─────────────────────────

/** Nightly price for one date — EXACTLY the same rule as the booking engine
 *  (CalendarDay custom price → weekendPrice on Thu/Fri → basePrice), so the
 *  total shown to the guest always matches the quote at checkout. */
export function nightlyPrice(date: string, base: number, weekend: number, custom?: number | null): number {
  if (custom != null) return custom;
  return isWeekend(date) && weekend > 0 ? weekend : base;
}

export type StayTotals = {
  nights: number;
  nightly: { date: string; price: number; isWeekend: boolean; custom: boolean }[];
  baseAmount: number;
  cleaningFee: number;
  deposit: number;
  totalAmount: number;
};

/** Totals for one property over the selected range (display only — the authoritative
 *  quote comes from bookings.quoteStay at booking time) */
function totalsFor(
  base: number, weekend: number, cleaningFee: number, deposit: number,
  nights: string[], dayMap: Map<string, number | null>,
): StayTotals | null {
  if (!nights.length) return null;
  const nightly = nights.map((date) => {
    const custom = dayMap.get(date);
    const price = nightlyPrice(date, base, weekend, custom);
    return { date, price, isWeekend: isWeekend(date), custom: custom != null };
  });
  const baseAmount = nightly.reduce((s, n) => s + n.price, 0);
  const totalAmount = Math.max(0, baseAmount + cleaningFee);
  return {
    nights: nightly.length,
    nightly,
    baseAmount,
    cleaningFee,
    deposit,
    totalAmount,
  };
}

// ───────────────────────── Search ─────────────────────────

export type StaySearchParams = {
  q?: string;
  cityId?: string;
  /** Region scope (id or Latin slug) — includes all descendants */
  regionSlug?: string;
  types?: string[];
  minPrice?: number;
  maxPrice?: number;
  minBedrooms?: number;
  minBathrooms?: number;
  /** total guests (adults + children) — capacity must cover it */
  guests?: number;
  amenities?: string[];
  minRating?: number;
  instantOnly?: boolean;
  /** Gregorian ISO "YYYY-MM-DD" (converted client-side from Jalali URL params) */
  checkIn?: string;
  checkOut?: string;
  bbox?: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  circle?: { lat: number; lng: number; radiusMeters: number };
  sort?: StaySort;
  page?: number;
  pageSize?: number;
};

export type StayCard = {
  id: string;
  code: string;
  slug: string | null;
  title: string;
  type: string;
  typeLabel: string;
  city: string | null;
  province: string | null;
  area: string | null;
  region: { id: string; name: string; nameEn: string; type: string; geoStatus: string } | null;
  locationLabel: string;
  address: string;
  lat: number | null;
  lng: number | null;
  basePrice: number;
  weekendPrice: number;
  cleaningFee: number;
  deposit: number;
  bedrooms: number;
  bathrooms: number;
  capacity: number;
  beds: number;
  minNights: number;
  instantBooking: boolean;
  ratingAvg: number;
  reviewCount: number;
  viewCount: number;
  isFeatured: boolean;
  image: string | null;
  imageCount: number;
  amenities: { key: string; name: string; icon: string }[];
  /** present only when a date range was requested */
  stay?: {
    nights: number;
    nightly: { date: string; price: number; isWeekend: boolean; custom: boolean }[];
    baseAmount: number;
    cleaningFee: number;
    deposit: number;
    totalAmount: number;
  } | null;
};

export async function searchStays(p: StaySearchParams) {
  if (p.checkIn && p.checkOut) await expireStaleHolds();
  const page = Math.max(1, p.page ?? 1);
  const pageSize = Math.min(36, Math.max(1, p.pageSize ?? 12));

  const where: Record<string, unknown> = { ...STAY_WHERE };

  if (p.q) {
    where.OR = [
      { title: { contains: p.q } },
      { address: { contains: p.q } },
      { code: { contains: p.q.toUpperCase() } },
    ];
  }
  if (p.cityId) where.cityId = p.cityId;
  if (p.regionSlug) {
    const ids = await regionWithDescendantsIds(p.regionSlug);
    if (!ids.length) {
      // unknown/inactive region → match nothing (never leak unrelated results)
      where.id = "__no_match__";
    } else {
      where.regionId = ids.length === 1 ? ids[0] : { in: ids };
    }
  }
  if (p.types?.length) {
    const valid = p.types.filter((t) => t in STAY_TYPES);
    if (valid.length) where.type = { in: valid };
  }
  if (p.minBedrooms != null) where.bedrooms = { gte: p.minBedrooms };
  if (p.minBathrooms != null) where.bathrooms = { gte: p.minBathrooms };
  if (p.guests != null && p.guests > 0) where.capacity = { gte: Math.min(50, p.guests) };
  if (p.minPrice != null || p.maxPrice != null) {
    where.basePrice = {
      gt: 0,
      ...(p.minPrice != null ? { gte: p.minPrice } : {}),
      ...(p.maxPrice != null ? { lte: p.maxPrice } : {}),
    };
  }
  if (p.minRating != null && p.minRating > 0) {
    where.ratingAvg = { gte: Math.min(5, p.minRating) };
  }
  if (p.instantOnly) where.instantBooking = true;
  if (p.amenities?.length) {
    where.amenities = { some: { amenity: { key: { in: p.amenities } } } };
  }
  if (p.bbox) {
    where.lat = { gte: p.bbox.minLat, lte: p.bbox.maxLat };
    where.lng = { gte: p.bbox.minLng, lte: p.bbox.maxLng };
  }
  if (p.circle) {
    const bounds = circleToBounds(p.circle.lat, p.circle.lng, p.circle.radiusMeters);
    if (!bounds) {
      where.id = "__no_match__";
    } else {
      const latRange = p.bbox
        ? { min: Math.max(p.bbox.minLat, bounds.minLat), max: Math.min(p.bbox.maxLat, bounds.maxLat) }
        : { min: bounds.minLat, max: bounds.maxLat };
      const lngRange = p.bbox
        ? { min: Math.max(p.bbox.minLng, bounds.minLng), max: Math.min(p.bbox.maxLng, bounds.maxLng) }
        : { min: bounds.minLng, max: bounds.maxLng };
      if (latRange.min > latRange.max || lngRange.min > lngRange.max) {
        where.id = "__no_match__";
      } else {
        where.lat = { gte: latRange.min, lte: latRange.max };
        where.lng = { gte: lngRange.min, lte: lngRange.max };
      }
    }
  }

  // ── Availability: exclude stays whose nights conflict with an active
  //    booking or a host-blocked calendar day. Same overlap semantics as
  //    bookings.assertAvailable (the hard booking-time guard), so a stay
  //    shown as bookable here can never collide at checkout.
  const hasRange = !!(p.checkIn && p.checkOut && isValidDateStr(p.checkIn) && isValidDateStr(p.checkOut) && p.checkIn < p.checkOut);
  const rangeIn = hasRange ? p.checkIn! : null;
  const rangeOut = hasRange ? p.checkOut! : null;
  if (hasRange && rangeIn && rangeOut) {
    if (rangeIn < todayStr()) throw badRequest("تاریخ ورود نمی‌تواند در گذشته باشد");
    where.bookings = {
      none: {
        status: { in: ACTIVE_STATUSES },
        checkIn: { lt: rangeOut },
        checkOut: { gt: rangeIn },
      },
    };
    where.calendarDays = {
      none: {
        isBlocked: true,
        date: { gte: rangeIn, lt: rangeOut },
      },
    };
  }

  // Indexed bounding query first; exact Haversine filtering removes corner
  // false positives before count and pagination are calculated.
  if (p.circle && where.id !== "__no_match__") {
    const candidates = await db.property.findMany({
      where: where as never,
      select: { id: true, lat: true, lng: true },
    });
    const circleIds = candidates
      .filter((row) => row.lat != null && row.lng != null &&
        distanceMeters(p.circle!.lat, p.circle!.lng, row.lat, row.lng) <= p.circle!.radiusMeters)
      .map((row) => row.id);
    where.id = circleIds.length ? { in: circleIds } : "__no_match__";
  }

  const orderBy: Record<string, string | object>[] =
    p.sort === "PRICE_ASC" ? [{ basePrice: "asc" }]
    : p.sort === "PRICE_DESC" ? [{ basePrice: "desc" }]
    : p.sort === "RATING" ? [{ ratingAvg: "desc" }, { reviewCount: "desc" }]
    : p.sort === "MOST_VIEWED" ? [{ viewCount: "desc" }]
    : [{ isFeatured: "desc" }, { createdAt: "desc" }];

  const [total, items] = await Promise.all([
    db.property.count({ where }),
    db.property.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        city: { include: { province: true } },
        area: true,
        region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true } },
        images: { orderBy: { sort: "asc" }, take: 1 },
        amenities: { include: { amenity: true } },
        _count: { select: { images: true } },
      },
    }),
  ]);

  // per-stay totals + pins (batched — no N+1)
  const ids = items.map((r) => r.id);
  const nights = hasRange ? nightsOf(p.checkIn!, p.checkOut!) : [];
  const [days, pinRows] = await Promise.all([
    nights.length && ids.length
      ? db.calendarDay.findMany({ where: { propertyId: { in: ids }, date: { in: nights } }, select: { propertyId: true, date: true, price: true } })
      : Promise.resolve([]),
    db.property.findMany({
      where: { ...(where as object), lat: { not: null }, lng: { not: null } },
      select: { id: true, lat: true, lng: true, title: true, basePrice: true, ratingAvg: true, slug: true, bedrooms: true, buildArea: true, capacity: true, reviewCount: true, images: { orderBy: { sort: "asc" }, take: 1, select: { url: true } } },
      take: 300,
    }),
  ]);

  const daysByProp = new Map<string, Map<string, number | null>>();
  for (const d of days) {
    let m = daysByProp.get(d.propertyId);
    if (!m) { m = new Map(); daysByProp.set(d.propertyId, m); }
    m.set(d.date, d.price);
  }

  const cards: StayCard[] = items.map((r) => {
    const dayMap = daysByProp.get(r.id) ?? new Map<string, number | null>();
    const stay = nights.length
      ? totalsFor(r.basePrice, r.weekendPrice, r.cleaningFee, r.deposit, nights, dayMap)
      : null;
    return {
      id: r.id,
      code: r.code,
      slug: r.slug ?? null,
      title: r.title,
      type: r.type,
      typeLabel: STAY_TYPES[r.type] ?? r.type,
      city: r.city?.name ?? null,
      province: r.city?.province?.name ?? null,
      area: r.area?.name ?? null,
      region: r.region ? { id: r.region.id, name: r.region.name, nameEn: r.region.nameEn, type: r.region.type, geoStatus: r.region.geoStatus } : null,
      locationLabel: r.region?.name ?? r.area?.name ?? r.city?.name ?? "",
      address: r.address,
      lat: r.lat,
      lng: r.lng,
      basePrice: r.basePrice,
      weekendPrice: r.weekendPrice,
      cleaningFee: r.cleaningFee,
      deposit: r.deposit,
      bedrooms: r.bedrooms,
      bathrooms: r.bathrooms,
      capacity: r.capacity,
      beds: r.beds,
      minNights: r.minNights,
      instantBooking: r.instantBooking,
      ratingAvg: r.ratingAvg,
      reviewCount: r.reviewCount,
      viewCount: r.viewCount,
      isFeatured: r.isFeatured,
      image: r.images?.[0]?.url ?? null,
      imageCount: r._count?.images ?? 0,
      amenities: (r.amenities ?? []).slice(0, 6).map((a) => ({ key: a.amenity.key, name: a.amenity.name, icon: a.amenity.icon })),
      stay,
    };
  });

  return {
    items: cards,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    checkIn: hasRange ? p.checkIn! : null,
    checkOut: hasRange ? p.checkOut! : null,
    pins: pinRows
      .filter((x) => x.lat != null && x.lng != null)
      .map((x) => ({
        id: x.id,
        lat: x.lat!,
        lng: x.lng!,
        title: x.title,
        price: x.basePrice,
        ratingAvg: x.ratingAvg,
        slug: x.slug,
        bedrooms: x.bedrooms,
        buildArea: x.buildArea,
        capacity: x.capacity,
        reviewCount: x.reviewCount,
        image: x.images?.[0]?.url ?? null,
      })),
  };
}

// ───────────────────────── Detail ─────────────────────────

export type StayReview = {
  id: string;
  rating: number;
  cleanliness: number;
  accuracy: number;
  location: number;
  comment: string;
  hostReply: string | null;
  createdAt: Date;
  userName: string | null;
};

export async function stayDetail(idOrSlug: string, viewer?: SafeUser | null, opts?: { countView?: boolean }) {
  let prop = (await db.property.findUnique({
    where: { id: idOrSlug },
    include: {
      city: { include: { province: true } },
      area: true,
      region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true, parentId: true } },
      images: { orderBy: { sort: "asc" } },
      amenities: { include: { amenity: true } },
      host: { select: { id: true, fullName: true, avatarUrl: true, isHostVerified: true, createdAt: true } },
      reviews: {
        where: { status: "APPROVED" },
        include: { user: { select: { fullName: true } } },
        orderBy: { createdAt: "desc" },
        take: 20,
      },
    },
  })) as StayDetailRow | null;

  if (!prop && /^[a-z0-9-]+$/.test(idOrSlug)) {
    prop = (await db.property.findUnique({
      where: { slug: idOrSlug },
      include: {
        city: { include: { province: true } },
        area: true,
        region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true, parentId: true } },
        images: { orderBy: { sort: "asc" } },
        amenities: { include: { amenity: true } },
        host: { select: { id: true, fullName: true, avatarUrl: true, isHostVerified: true, createdAt: true } },
        reviews: {
          where: { status: "APPROVED" },
          include: { user: { select: { fullName: true } } },
          orderBy: { createdAt: "desc" },
          take: 20,
        },
      },
    })) as StayDetailRow | null;
  }

  if (!prop) throw notFound("اقامتگاه یافت نشد");
  if (prop.basePrice <= 0) throw notFound("این اقامتگاه برای رزرو آنلاین فعال نیست");

  const isOwnerOrAdmin = viewer && (viewer.id === prop.hostId || viewer.id === prop.agentId || ["SUPER_ADMIN", "ADMIN"].includes(viewer.role));
  if (prop.status !== "PUBLISHED" && !isOwnerOrAdmin) throw notFound("این اقامتگاه در دسترس نیست");

  if (opts?.countView !== false && !isOwnerOrAdmin) {
    await db.property.update({ where: { id: prop.id }, data: { viewCount: { increment: 1 } } }).catch(() => {});
  }

  const favorited = viewer
    ? !!(await db.favorite.findUnique({ where: { userId_propertyId: { userId: viewer.id, propertyId: prop.id } } }))
    : false;

  // similar stays: same region first, then same city — real rows only
  const similarRegionIds = prop.regionId ? await regionWithDescendantsIds(prop.regionId) : [];
  const [similar, hostStays, successfulBookings] = await Promise.all([
    db.property.findMany({
      where: {
        id: { not: prop.id },
        ...STAY_WHERE,
        OR: [
          ...(similarRegionIds.length ? [{ regionId: { in: similarRegionIds } }] : []),
          ...(prop.cityId ? [{ cityId: prop.cityId }] : []),
        ],
      },
      include: {
        city: { select: { name: true } },
        region: { select: { id: true, name: true, nameEn: true, type: true, geoStatus: true } },
        images: { orderBy: { sort: "asc" }, take: 1 },
        _count: { select: { images: true } },
      },
      orderBy: [{ isFeatured: "desc" }, { ratingAvg: "desc" }],
      take: 6,
    }),
    // سایر اقامتگاه‌های همین میزبان (سبک ججیگا: «سایر اقامتگاه‌های X») — ردیف‌های واقعی
    db.property.findMany({
      where: { hostId: prop.hostId, id: { not: prop.id }, ...STAY_WHERE },
      include: { images: { orderBy: { sort: "asc" }, take: 1 } },
      orderBy: [{ isFeatured: "desc" }, { ratingAvg: "desc" }],
      take: 6,
    }).catch(() => []),
    // «N رزرو موفق» — تعداد واقعی رزروهای تأییدشده/تکمیل‌شده این اقامتگاه
    db.booking.count({
      where: { propertyId: prop.id, status: { in: [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED] } },
    }).catch(() => 0),
  ]);

  const detail = mapStayDetail(prop);
  return {
    ...detail,
    favorited,
    bookingsCount: successfulBookings,
    hostStays: hostStays.map((h) => ({
      id: h.id,
      slug: h.slug ?? null,
      title: h.title,
      basePrice: h.basePrice,
      image: h.images?.[0]?.url ?? null,
      bedrooms: h.bedrooms,
      buildArea: h.buildArea,
      capacity: h.capacity,
      beds: h.beds,
      ratingAvg: h.ratingAvg,
      reviewCount: h.reviewCount,
      instantBooking: h.instantBooking,
    })),
    similar: similar.map((s) => ({
      id: s.id,
      slug: s.slug ?? null,
      title: s.title,
      typeLabel: STAY_TYPES[s.type] ?? s.type,
      locationLabel: s.region?.name ?? s.city?.name ?? "",
      basePrice: s.basePrice,
      ratingAvg: s.ratingAvg,
      reviewCount: s.reviewCount,
      image: s.images?.[0]?.url ?? null,
      instantBooking: s.instantBooking,
      bedrooms: s.bedrooms,
      buildArea: s.buildArea,
      capacity: s.capacity,
    })),
  };
}

type StayDetailRow = {
  id: string; code: string; slug: string | null; title: string; type: string;
  hostId: string; agentId: string | null; cityId: string | null; regionId: string | null;
  status: string; createdAt: Date;
  description: string; address: string; lat: number | null; lng: number | null;
  buildArea: number | null; landArea: number | null;
  bedrooms: number; bathrooms: number; capacity: number; beds: number; floors: number;
  basePrice: number; weekendPrice: number; cleaningFee: number; deposit: number; minNights: number;
  checkInTime: string; checkOutTime: string; rules: string; cancelPolicy: string; instantBooking: boolean;
  videoUrl: string | null; videoPosterUrl: string | null;
  ratingAvg: number; reviewCount: number; viewCount: number; isFeatured: boolean;
  city: { name: string; province: { name: string } } | null;
  area: { name: string } | null;
  region: { id: string; name: string; nameEn: string; type: string; geoStatus: string } | null;
  images: { url: string }[];
  amenities: { amenity: { key: string; name: string; icon: string } }[];
  host: { id: string; fullName: string | null; avatarUrl: string | null; isHostVerified: boolean; createdAt: Date } | null;
  reviews: { id: string; rating: number; cleanliness: number; accuracy: number; location: number; comment: string; hostReply: string | null; createdAt: Date; user: { fullName: string | null } }[];
};

function mapStayDetail(r: StayDetailRow) {
  const breakdown = { cleanliness: 0, accuracy: 0, location: 0 };
  for (const rev of r.reviews) {
    breakdown.cleanliness += rev.cleanliness;
    breakdown.accuracy += rev.accuracy;
    breakdown.location += rev.location;
  }
  const n = r.reviews.length || 1;
  return {
    id: r.id,
    code: r.code,
    slug: r.slug ?? null,
    title: r.title,
    type: r.type,
    typeLabel: STAY_TYPES[r.type] ?? r.type,
    description: r.description,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    city: r.city?.name ?? null,
    province: r.city?.province?.name ?? null,
    area: r.area?.name ?? null,
    region: r.region ? { id: r.region.id, name: r.region.name, nameEn: r.region.nameEn, type: r.region.type, geoStatus: r.region.geoStatus } : null,
    locationLabel: r.region?.name ?? r.area?.name ?? r.city?.name ?? "",
    buildArea: r.buildArea,
    landArea: r.landArea,
    bedrooms: r.bedrooms,
    bathrooms: r.bathrooms,
    capacity: r.capacity,
    beds: r.beds,
    floors: r.floors,
    basePrice: r.basePrice,
    weekendPrice: r.weekendPrice,
    cleaningFee: r.cleaningFee,
    deposit: r.deposit,
    minNights: r.minNights,
    checkInTime: r.checkInTime,
    checkOutTime: r.checkOutTime,
    rules: r.rules,
    rulesList: r.rules ? r.rules.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [],
    cancelPolicy: r.cancelPolicy,
    cancelPolicyLabel: CANCEL_POLICY_FA[r.cancelPolicy] ?? CANCEL_POLICY_FA.MODERATE,
    instantBooking: r.instantBooking,
    ratingAvg: r.ratingAvg,
    reviewCount: r.reviewCount,
    viewCount: r.viewCount,
    isFeatured: r.isFeatured,
    images: (r.images ?? []).map((i) => i.url),
    videos: parseStoredPropertyVideos(r.videoUrl, r.videoPosterUrl),
    amenities: (r.amenities ?? []).map((a) => ({ key: a.amenity.key, name: a.amenity.name, icon: a.amenity.icon })),
    host: r.host
      ? {
          id: r.host.id,
          name: r.host.fullName ?? "میزبان",
          photo: r.host.avatarUrl,
          verified: r.host.isHostVerified,
          since: r.host.createdAt,
        }
      : null,
    reviews: (r.reviews ?? []).map((rev) => ({
      id: rev.id,
      rating: rev.rating,
      cleanliness: rev.cleanliness,
      accuracy: rev.accuracy,
      location: rev.location,
      comment: rev.comment,
      hostReply: rev.hostReply,
      createdAt: rev.createdAt,
      userName: rev.user?.fullName ? maskName(rev.user.fullName) : "مهمان ویلاسنتو",
    })),
    ratingBreakdown: {
      cleanliness: Math.round((breakdown.cleanliness / n) * 10) / 10,
      accuracy: Math.round((breakdown.accuracy / n) * 10) / 10,
      location: Math.round((breakdown.location / n) * 10) / 10,
    },
  };
}

/** Privacy: show first name + family initial (مهدی ع.) */
function maskName(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length <= 1) return parts[0];
  return `${parts[0]} ${parts[1][0]}.`;
}

// ───────────────────────── Availability calendar ─────────────────────────

export async function stayAvailability(idOrSlug: string, months = 6) {
  await expireStaleHolds();
  const prop = await db.property.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }], ...STAY_WHERE },
    select: { id: true, basePrice: true, weekendPrice: true, minNights: true },
  });
  if (!prop) throw notFound("اقامتگاه یافت نشد");

  const start = todayStr();
  const end = addDays(start, Math.min(12, Math.max(1, months)) * 31 + 7);

  const [days, bookings] = await Promise.all([
    db.calendarDay.findMany({
      where: { propertyId: prop.id, date: { gte: start, lte: end } },
      select: { date: true, price: true, isBlocked: true, note: true },
    }),
    db.booking.findMany({
      where: {
        propertyId: prop.id,
        status: { in: ACTIVE_STATUSES },
        checkIn: { lte: end },
        checkOut: { gt: start },
      },
      select: { checkIn: true, checkOut: true },
    }),
  ]);

  const dayMap = new Map(days.map((d) => [d.date, d]));
  const nights: { date: string; price: number; isBlocked: boolean; isBooked: boolean; isPast: boolean }[] = [];
  let cur = start;
  let guard = 0;
  while (cur <= end && guard++ < 500) {
    const d = dayMap.get(cur);
    const booked = bookings.some((b) => cur >= b.checkIn && cur < b.checkOut);
    nights.push({
      date: cur,
      price: d?.price ?? nightlyPrice(cur, prop.basePrice, prop.weekendPrice),
      isBlocked: d?.isBlocked ?? false,
      isBooked: booked,
      isPast: false,
    });
    cur = addDays(cur, 1);
  }

  return {
    propertyId: prop.id,
    from: start,
    to: end,
    minNights: prop.minNights,
    nights,
  };
}
