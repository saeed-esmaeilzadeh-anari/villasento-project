import { db } from "@/lib/db";
import { isRegionWithinSelectedCity } from "@/lib/region-location";
import { badRequest, forbidden, notFound } from "../http";
import { audit } from "../audit";
import type { SafeUser } from "../session";
import { getSetting } from "../settings";
import { todayStr, addDays, isValidDateStr } from "../dates";
import { ACTIVE_STATUSES, BOOKING_STATUS, expireStaleHolds } from "./bookings";
import { MAX_PROPERTY_VIDEOS, normalizePropertyVideos, parseStoredPropertyVideos, serializePropertyVideos, type PropertyVideo } from "@/lib/propertyVideos";
import { isUploadOwner } from "@/server/upload";

export const HOST_STAY_TYPES = ["VILLA", "GARDEN_VILLA", "GARDEN", "HOUSE", "APARTMENT"] as const;
const CANCEL_POLICIES = ["FLEXIBLE", "MODERATE", "STRICT"] as const;
const MAX_IMAGES = 20;
const MAX_CALENDAR_DAYS = 180;

export type HostStayInput = {
  title: string;
  description: string;
  type: string;
  provinceId?: string;
  provinceRegionId?: string;
  cityRegionId?: string;
  cityId?: string;
  regionId?: string;
  address: string;
  lat?: number | null;
  lng?: number | null;
  buildArea?: number | null;
  landArea?: number | null;
  bedrooms: number;
  bathrooms: number;
  floors: number;
  capacity: number;
  beds: number;
  basePrice: number;
  weekendPrice: number;
  cleaningFee: number;
  deposit: number;
  minNights: number;
  checkInTime: string;
  checkOutTime: string;
  rules: string;
  cancelPolicy: string;
  instantBooking: boolean;
  images: string[];
  videos?: PropertyVideo[];
  amenityKeys: string[];
};

export type CalendarDayInput = {
  date: string;
  price: number | null;
  isBlocked: boolean;
  note?: string | null;
};

function stayCode() {
  return "ST-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
}

function validateInput(input: HostStayInput) {
  if (input.title.trim().length < 5 || input.title.trim().length > 120) {
    throw badRequest("عنوان اقامتگاه باید بین ۵ تا ۱۲۰ نویسه باشد");
  }
  if (input.description.trim().length < 30) throw badRequest("توضیحات اقامتگاه باید حداقل ۳۰ نویسه باشد");
  if (!(HOST_STAY_TYPES as readonly string[]).includes(input.type)) throw badRequest("نوع اقامتگاه معتبر نیست");
  if (!input.cityId && !input.cityRegionId && !input.regionId) throw badRequest("انتخاب شهر یا منطقه واقعی برای اقامتگاه الزامی است");
  if (input.address.trim().length < 5) throw badRequest("نشانی یا محدوده اقامتگاه را کامل کنید");
  if (!Number.isInteger(input.basePrice) || input.basePrice <= 0) throw badRequest("قیمت پایه هر شب باید بیشتر از صفر باشد");
  if (![input.weekendPrice, input.cleaningFee, input.deposit].every((n) => Number.isInteger(n) && n >= 0)) {
    throw badRequest("قیمت تعطیلات، هزینه نظافت و ودیعه باید عدد صحیح و نامنفی باشند");
  }
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 50) throw badRequest("ظرفیت باید بین ۱ تا ۵۰ نفر باشد");
  if (!Number.isInteger(input.beds) || input.beds < 0 || input.beds > 50) throw badRequest("تعداد تخت معتبر نیست");
  if (!Number.isInteger(input.bedrooms) || input.bedrooms < 0 || input.bedrooms > 30) throw badRequest("تعداد اتاق خواب معتبر نیست");
  if (!Number.isInteger(input.bathrooms) || input.bathrooms < 0 || input.bathrooms > 20) throw badRequest("تعداد سرویس بهداشتی معتبر نیست");
  if (!Number.isInteger(input.floors) || input.floors < 1 || input.floors > 30) throw badRequest("تعداد طبقات معتبر نیست");
  if (!Number.isInteger(input.minNights) || input.minNights < 1 || input.minNights > 30) throw badRequest("حداقل شب اقامت باید بین ۱ تا ۳۰ باشد");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.checkInTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.checkOutTime)) {
    throw badRequest("ساعت ورود و خروج را به‌صورت ساعت و دقیقه وارد کنید");
  }
  if (!(CANCEL_POLICIES as readonly string[]).includes(input.cancelPolicy)) throw badRequest("قانون لغو رزرو معتبر نیست");
  if (!Array.isArray(input.images) || input.images.length < 1 || input.images.length > MAX_IMAGES) {
    throw badRequest(`برای اقامتگاه حداقل یک و حداکثر ${MAX_IMAGES} تصویر لازم است`);
  }
  if (input.images.some((url) => typeof url !== "string" || !/^\/api\/files\/\d{4}-\d{2}\/[a-z0-9]+\.(?:webp|jpe?g|png)$/i.test(url))) {
    throw badRequest("آدرس تصاویر بارگذاری‌شده معتبر نیست");
  }
  const videos = input.videos ?? [];
  if (!Array.isArray(videos) || videos.length > MAX_PROPERTY_VIDEOS) {
    throw badRequest(`حداکثر ${MAX_PROPERTY_VIDEOS} ویدیو برای هر اقامتگاه مجاز است`);
  }
  const normalizedVideos = normalizePropertyVideos(videos);
  if (normalizedVideos.length !== videos.length) throw badRequest("فهرست ویدیوها نامعتبر یا شامل آدرس تکراری است");
  const validVideoUrl = (url: string) => /^\/api\/files\/\d{4}-\d{2}\/[a-z0-9][a-z0-9._-]{0,160}\.(mp4|webm)$/i.test(url) || /^https:\/\//i.test(url);
  const validPosterUrl = (url: string) => /^\/api\/files\/\d{4}-\d{2}\/[a-z0-9][a-z0-9._-]{0,160}\.webp$/i.test(url) || /^https:\/\//i.test(url);
  if (normalizedVideos.some((video) => !validVideoUrl(video.url) || (video.posterUrl && !validPosterUrl(video.posterUrl)))) {
    throw badRequest("آدرس یکی از ویدیوهای انتخاب‌شده معتبر نیست");
  }
  if (!Array.isArray(input.amenityKeys) || input.amenityKeys.length > 50) throw badRequest("فهرست امکانات معتبر نیست");
  if (input.lat != null && (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90)) throw badRequest("عرض جغرافیایی معتبر نیست");
  if (input.lng != null && (!Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180)) throw badRequest("طول جغرافیایی معتبر نیست");
  if ((input.lat == null) !== (input.lng == null)) throw badRequest("برای ثبت مختصات، طول و عرض جغرافیایی را هر دو وارد کنید");
  for (const n of [input.buildArea, input.landArea]) {
    if (n != null && (!Number.isInteger(n) || n < 0 || n > 1_000_000)) throw badRequest("متراژ باید عدد صحیح و نامنفی باشد");
  }
}

async function resolveStayLocation(input: HostStayInput) {
  let regionId: string | null = null;
  let cityId: string | null = input.cityId || null;

  const region = input.regionId
    ? await db.region.findFirst({
        where: { OR: [{ id: input.regionId }, { nameEn: input.regionId }], isActive: true },
        select: { id: true, name: true, legacyCityId: true, parentId: true, provinceId: true, type: true },
      })
    : null;
  if (input.regionId && !region) throw badRequest("منطقه انتخابی یافت نشد یا غیرفعال است");

  const cityRegion = input.cityRegionId
    ? await db.region.findFirst({
        where: { id: input.cityRegionId, type: "CITY", isActive: true },
        select: { id: true, name: true, legacyCityId: true, parentId: true, provinceId: true, type: true },
      })
    : null;
  if (input.cityRegionId && !cityRegion) throw badRequest("شهر انتخابی در ساختار مناطق معتبر نیست");

  const anchor = region ?? cityRegion;
  const regionPath: { id: string; name: string; legacyCityId: string | null; parentId: string | null; provinceId: string | null; type: string }[] = [];
  let cursor = anchor;
  for (let depth = 0; cursor && depth < 12; depth++) {
    regionPath.push(cursor);
    cursor = cursor.parentId
      ? await db.region.findFirst({
          where: { id: cursor.parentId, isActive: true },
          select: { id: true, name: true, legacyCityId: true, parentId: true, provinceId: true, type: true },
        })
      : null;
  }

  if (region && cityRegion && !isRegionWithinSelectedCity(regionPath, cityRegion)) {
    throw badRequest("منطقه انتخاب‌شده به شهر انتخاب‌شده متصل نیست");
  }

  const provinceRegion = input.provinceRegionId
    ? await db.region.findFirst({
        where: { id: input.provinceRegionId, type: "PROVINCE", isActive: true },
        select: { id: true, name: true },
      })
    : null;
  if (input.provinceRegionId && !provinceRegion) throw badRequest("استان انتخابی در ساختار مناطق معتبر نیست");

  if (provinceRegion && anchor) {
    const linkedProvince = regionPath.some((item) => item.id === provinceRegion.id) || anchor.provinceId === provinceRegion.id;
    if (!linkedProvince) throw badRequest("شهر یا منطقه انتخاب‌شده متعلق به استان انتخاب‌شده نیست");
  }

  const legacyCityIds = [...new Set(regionPath.map((item) => item.legacyCityId).filter((value): value is string => Boolean(value)))];
  if (cityId && legacyCityIds.length && !legacyCityIds.includes(cityId)) {
    throw badRequest("شهر انتخاب‌شده با منطقه انتخابی هم‌خوانی ندارد");
  }
  if (!cityId && legacyCityIds.length) cityId = legacyCityIds[0];

  const hasRealCityInPath = Boolean(cityRegion) || regionPath.some((item) => item.type === "CITY");
  const pathProvince = regionPath.find((item) => item.type === "PROVINCE");

  if (cityId) {
    const city = await db.city.findUnique({
      where: { id: cityId },
      select: { id: true, provinceId: true, province: { select: { name: true } } },
    });
    if (!city) throw badRequest("شهر انتخابی معتبر نیست");
    if (input.provinceId && city.provinceId !== input.provinceId) {
      throw badRequest("شهر انتخاب‌شده متعلق به استان انتخاب‌شده نیست");
    }
    if (provinceRegion && normalizeLocationName(city.province.name) !== normalizeLocationName(provinceRegion.name)) {
      throw badRequest("استان شهر انتخاب‌شده با استان منطقه هم‌خوانی ندارد");
    }
    if (pathProvince && normalizeLocationName(city.province.name) !== normalizeLocationName(pathProvince.name)) {
      throw badRequest("منطقه انتخاب‌شده در استان دیگری قرار دارد");
    }
    if (region && !hasRealCityInPath && !legacyCityIds.includes(cityId)) {
      throw badRequest("منطقه انتخاب‌شده به شهر انتخابی متصل نیست");
    }
  }

  if (!cityId && !hasRealCityInPath) throw badRequest("شهر انتخاب‌شده باید از ساختار واقعی مناطق انتخاب شود");
  regionId = region?.id ?? cityRegion?.id ?? null;
  return { cityId, regionId };
}

function normalizeLocationName(value: string) {
  return value
    .replace(/^استان\s*/, "")
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa");
}

async function validateImageOwnership(user: SafeUser, images: string[], allowedExistingUrls: string[] = []) {
  const localUrls = [...new Set(images)];
  if (!localUrls.length) return;
  const allowedExisting = new Set(allowedExistingUrls);

  const [otherReferences, ownReferences, uploadOwnership] = await Promise.all([
    db.propertyImage.findMany({
      where: { url: { in: localUrls }, property: { is: { hostId: { not: user.id } } } },
      select: { url: true },
    }),
    db.propertyImage.findMany({
      where: { url: { in: localUrls }, property: { is: { hostId: user.id } } },
      select: { url: true },
    }),
    Promise.all(localUrls.map((url) => isUploadOwner(url, user.id))),
  ]);
  const usedByAnotherHost = new Set(otherReferences.map((row) => row.url));
  const alreadyAttachedToHost = new Set(ownReferences.map((row) => row.url));

  if (localUrls.some((url) => usedByAnotherHost.has(url) && !allowedExisting.has(url))) {
    throw badRequest("یکی از تصاویر در اقامتگاه میزبان دیگری استفاده می‌شود");
  }
  if (localUrls.some((url, index) => !allowedExisting.has(url) && !alreadyAttachedToHost.has(url) && !uploadOwnership[index])) {
    throw badRequest("مالکیت یکی از تصاویر انتخاب‌شده قابل تأیید نیست؛ تصویر را از حساب خود بارگذاری کنید");
  }
}

async function validateVideoOwnership(user: SafeUser, videos: PropertyVideo[] | undefined, allowedExistingUrls: string[] = []) {
  const mediaUrls = [...new Set((videos ?? []).flatMap((video) => [video.url, video.posterUrl ?? ""])
    .filter((url) => url.startsWith("/api/files/") || /^https:\/\//i.test(url)))];
  if (!mediaUrls.length) return;
  const allowedExisting = new Set(allowedExistingUrls);

  const references = (urls: string[]) => urls.flatMap((url) => [
    { videoUrl: { contains: url } },
    { videoPosterUrl: { contains: url } },
  ]);
  const [otherReferences, ownReferences, uploadOwnership] = await Promise.all([
    db.property.findMany({
      where: { hostId: { not: user.id }, OR: references(mediaUrls) },
      select: { videoUrl: true, videoPosterUrl: true },
    }),
    db.property.findMany({
      where: { hostId: user.id, OR: references(mediaUrls) },
      select: { videoUrl: true, videoPosterUrl: true },
    }),
    Promise.all(mediaUrls.map((url) => url.startsWith("/api/files/") ? isUploadOwner(url, user.id) : Promise.resolve(false))),
  ]);
  const referencesUrl = (rows: { videoUrl: string | null; videoPosterUrl: string | null }[], url: string) =>
    rows.some((row) => row.videoUrl?.includes(url) || row.videoPosterUrl?.includes(url));

  if (mediaUrls.some((url) => referencesUrl(otherReferences, url) && !allowedExisting.has(url))) {
    throw badRequest("یکی از ویدیوها یا تصاویر پیش‌نمایش آن در اقامتگاه میزبان دیگری استفاده می‌شود");
  }
  if (mediaUrls.some((url, index) => !allowedExisting.has(url) && !referencesUrl(ownReferences, url) && !uploadOwnership[index])) {
    throw badRequest("مالکیت یکی از رسانه‌های انتخاب‌شده قابل تأیید نیست؛ فایل را از حساب خود بارگذاری کنید");
  }
}

async function validAmenities(keys: string[]) {
  const unique = [...new Set(keys)];
  const rows = unique.length ? await db.amenity.findMany({ where: { key: { in: unique } }, select: { id: true, key: true } }) : [];
  if (rows.length !== unique.length) throw badRequest("یک یا چند مورد از امکانات انتخاب‌شده در سامانه وجود ندارد");
  return rows;
}

const stayInclude = {
  city: { include: { province: { select: { name: true } } } },
  region: { select: { id: true, name: true, nameEn: true, type: true, lat: true, lng: true, geoStatus: true, legacyCityId: true } },
  images: { orderBy: { sort: "asc" as const }, select: { url: true } },
  amenities: { include: { amenity: { select: { key: true, name: true, icon: true } } } },
  _count: { select: { bookings: true } },
};

type HostStayRow = {
  id: string; code: string; slug: string | null; title: string; description: string;
  type: string; status: string; cityId: string | null;
  city: { name: string; province: { name: string } | null } | null;
  regionId: string | null; region: { id: string; name: string; nameEn: string; type: string; lat: number | null; lng: number | null; geoStatus: string; legacyCityId: string | null } | null;
  address: string; lat: number | null; lng: number | null; buildArea: number | null; landArea: number | null;
  bedrooms: number; bathrooms: number; floors: number; capacity: number; beds: number;
  basePrice: number; weekendPrice: number; cleaningFee: number; deposit: number; minNights: number;
  checkInTime: string; checkOutTime: string; rules: string; cancelPolicy: string; instantBooking: boolean;
  videoUrl: string | null; videoPosterUrl: string | null;
  images: { url: string }[];
  amenities: { amenity: { key: string; name: string; icon: string } }[];
  _count: { bookings: number };
  createdAt: Date; updatedAt: Date;
};

function mapHostStay(p: HostStayRow) {
  return {
    id: p.id,
    code: p.code,
    slug: p.slug,
    title: p.title,
    description: p.description,
    type: p.type,
    status: p.status,
    cityId: p.cityId,
    city: p.city?.name ?? null,
    province: p.city?.province?.name ?? null,
    regionId: p.regionId,
    regionName: p.region?.name ?? null,
    regionInfo: p.region ? {
      id: p.region.id, name: p.region.name, nameEn: p.region.nameEn, type: p.region.type,
      lat: p.region.lat, lng: p.region.lng, geoStatus: p.region.geoStatus, legacyCityId: p.region.legacyCityId,
    } : null,
    address: p.address,
    lat: p.lat,
    lng: p.lng,
    buildArea: p.buildArea,
    landArea: p.landArea,
    bedrooms: p.bedrooms,
    bathrooms: p.bathrooms,
    floors: p.floors,
    capacity: p.capacity,
    beds: p.beds,
    basePrice: p.basePrice,
    weekendPrice: p.weekendPrice,
    cleaningFee: p.cleaningFee,
    deposit: p.deposit,
    minNights: p.minNights,
    checkInTime: p.checkInTime,
    checkOutTime: p.checkOutTime,
    rules: p.rules,
    cancelPolicy: p.cancelPolicy,
    instantBooking: p.instantBooking,
    videos: parseStoredPropertyVideos(p.videoUrl, p.videoPosterUrl),
    images: p.images.map((i: { url: string }) => i.url),
    amenities: p.amenities.map((a: { amenity: { key: string; name: string; icon: string } }) => a.amenity),
    bookingCount: p._count.bookings,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export async function listHostStays(user: SafeUser) {
  const items = await db.property.findMany({
    where: { hostId: user.id, transactionType: "STAY" },
    include: stayInclude,
    orderBy: { updatedAt: "desc" },
  });
  return { items: items.map(mapHostStay), total: items.length };
}

export async function getHostStay(user: SafeUser, id: string) {
  const item = await db.property.findFirst({
    where: { id, hostId: user.id, transactionType: "STAY" },
    include: stayInclude,
  });
  if (!item) throw notFound("اقامتگاه در حساب شما یافت نشد");
  return mapHostStay(item);
}

function assertStayAdmin(user: SafeUser) {
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") throw forbidden();
}

export async function getAdminHostStay(user: SafeUser, id: string) {
  assertStayAdmin(user);
  const item = await db.property.findFirst({
    where: { id, transactionType: "STAY" },
    include: stayInclude,
  });
  if (!item) throw notFound("اقامتگاه موردنظر یافت نشد");
  return mapHostStay(item);
}

export async function updateAdminHostStay(user: SafeUser, id: string, input: HostStayInput) {
  assertStayAdmin(user);
  const current = await db.property.findFirst({
    where: { id, transactionType: "STAY" },
    include: { images: { select: { url: true } } },
  });
  if (!current) throw notFound("اقامتگاه موردنظر یافت نشد");

  validateInput(input);
  const existingVideos = parseStoredPropertyVideos(current.videoUrl, current.videoPosterUrl);
  await validateImageOwnership(user, input.images, current.images.map((image) => image.url));
  await validateVideoOwnership(user, input.videos, existingVideos.flatMap((video) => [video.url, video.posterUrl ?? ""]));
  const location = await resolveStayLocation(input);
  const amenityRows = await validAmenities(input.amenityKeys);

  await db.$transaction(async (tx) => {
    await tx.property.update({
      where: { id },
      data: {
        title: input.title.trim(),
        type: input.type,
        description: input.description.trim(),
        cityId: location.cityId,
        regionId: location.regionId,
        address: input.address.trim(),
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        buildArea: input.buildArea ?? null,
        landArea: input.landArea ?? null,
        bedrooms: input.bedrooms,
        bathrooms: input.bathrooms,
        floors: input.floors,
        capacity: input.capacity,
        beds: input.beds,
        basePrice: input.basePrice,
        weekendPrice: input.weekendPrice,
        cleaningFee: input.cleaningFee,
        deposit: input.deposit,
        minNights: input.minNights,
        checkInTime: input.checkInTime,
        checkOutTime: input.checkOutTime,
        rules: input.rules.trim(),
        cancelPolicy: input.cancelPolicy,
        instantBooking: input.instantBooking,
        ...(input.videos !== undefined ? serializePropertyVideos(input.videos) : {}),
      },
    });
    await tx.propertyImage.deleteMany({ where: { propertyId: id } });
    await tx.propertyImage.createMany({ data: input.images.map((url, sort) => ({ propertyId: id, url, sort })) });
    await tx.propertyAmenity.deleteMany({ where: { propertyId: id } });
    if (amenityRows.length) {
      await tx.propertyAmenity.createMany({ data: amenityRows.map((amenity) => ({ propertyId: id, amenityId: amenity.id })) });
    }
  });

  await audit({
    actorId: user.id,
    action: "STAY_ADMIN_UPDATE",
    entity: "Property",
    entityId: id,
    meta: { previousStatus: current.status, imageCount: input.images.length, videoCount: (input.videos ?? []).length },
  });
  return getAdminHostStay(user, id);
}

export async function createHostStay(user: SafeUser, input: HostStayInput) {
  validateInput(input);
  await validateImageOwnership(user, input.images);
  await validateVideoOwnership(user, input.videos);
  const location = await resolveStayLocation(input);
  const amenityRows = await validAmenities(input.amenityKeys);
  const requireApproval = (await getSetting("listing.requireApproval")) !== "false";
  const status = requireApproval ? "PENDING" : "PUBLISHED";
  const now = new Date();
  const validityDays = 60;

  const created = await db.property.create({
    data: {
      code: stayCode(),
      hostId: user.id,
      title: input.title.trim(),
      type: input.type,
      transactionType: "STAY",
      description: input.description.trim(),
      cityId: location.cityId,
      regionId: location.regionId,
      address: input.address.trim(),
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      buildArea: input.buildArea ?? null,
      landArea: input.landArea ?? null,
      bedrooms: input.bedrooms,
      bathrooms: input.bathrooms,
      floors: input.floors,
      capacity: input.capacity,
      beds: input.beds,
      basePrice: input.basePrice,
      weekendPrice: input.weekendPrice,
      cleaningFee: input.cleaningFee,
      deposit: input.deposit,
      minNights: input.minNights,
      checkInTime: input.checkInTime,
      checkOutTime: input.checkOutTime,
      rules: input.rules.trim(),
      cancelPolicy: input.cancelPolicy,
      instantBooking: input.instantBooking,
      ...serializePropertyVideos(input.videos ?? []),
      status,
      ...(status === "PUBLISHED" ? { publishedAt: now, expiresAt: new Date(now.getTime() + validityDays * 86400000) } : {}),
      images: { create: input.images.map((url, sort) => ({ url, sort })) },
      ...(amenityRows.length ? { amenities: { create: amenityRows.map((a) => ({ amenityId: a.id })) } } : {}),
    },
    select: { id: true, code: true, title: true, status: true },
  });

  if (user.role === "CUSTOMER") await db.user.update({ where: { id: user.id }, data: { role: "OWNER" } });
  await audit({ actorId: user.id, action: "STAY_CREATE", entity: "Property", entityId: created.id, meta: { code: created.code, title: created.title } });

  if (status === "PENDING" && (await getSetting("notify.adminNewListing")) !== "false") {
    const admins = await db.user.findMany({ where: { role: { in: ["ADMIN", "SUPER_ADMIN"] } }, select: { id: true } });
    if (admins.length) {
      await db.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          type: "STAY",
          title: "اقامتگاه جدید در انتظار بررسی",
          body: `اقامتگاه «${created.title}» برای بررسی ثبت شد.`,
          link: "/admin/listings",
        })),
      });
    }
  }
  return getHostStay(user, created.id);
}

export async function updateHostStay(user: SafeUser, id: string, input: HostStayInput) {
  const current = await db.property.findFirst({
    where: { id, hostId: user.id, transactionType: "STAY" },
    select: { id: true, status: true },
  });
  if (!current) throw notFound("اقامتگاه در حساب شما یافت نشد");
  validateInput(input);
  await validateImageOwnership(user, input.images);
  await validateVideoOwnership(user, input.videos);
  const location = await resolveStayLocation(input);
  const amenityRows = await validAmenities(input.amenityKeys);

  await db.$transaction(async (tx) => {
    await tx.property.update({
      where: { id },
      data: {
        title: input.title.trim(),
        type: input.type,
        description: input.description.trim(),
        cityId: location.cityId,
        regionId: location.regionId,
        address: input.address.trim(),
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        buildArea: input.buildArea ?? null,
        landArea: input.landArea ?? null,
        bedrooms: input.bedrooms,
        bathrooms: input.bathrooms,
        floors: input.floors,
        capacity: input.capacity,
        beds: input.beds,
        basePrice: input.basePrice,
        weekendPrice: input.weekendPrice,
        cleaningFee: input.cleaningFee,
        deposit: input.deposit,
        minNights: input.minNights,
        checkInTime: input.checkInTime,
        checkOutTime: input.checkOutTime,
        rules: input.rules.trim(),
        cancelPolicy: input.cancelPolicy,
        instantBooking: input.instantBooking,
        ...(input.videos !== undefined ? serializePropertyVideos(input.videos) : {}),
        ...(current.status === "PUBLISHED" ? { status: "PENDING", expiresAt: null } : {}),
      },
    });
    await tx.propertyImage.deleteMany({ where: { propertyId: id } });
    await tx.propertyImage.createMany({ data: input.images.map((url, sort) => ({ propertyId: id, url, sort })) });
    await tx.propertyAmenity.deleteMany({ where: { propertyId: id } });
    if (amenityRows.length) {
      await tx.propertyAmenity.createMany({ data: amenityRows.map((a) => ({ propertyId: id, amenityId: a.id })) });
    }
  });

  await audit({ actorId: user.id, action: "STAY_UPDATE", entity: "Property", entityId: id });
  if (current.status === "PUBLISHED" && (await getSetting("notify.adminNewListing")) !== "false") {
    const admins = await db.user.findMany({ where: { role: { in: ["ADMIN", "SUPER_ADMIN"] } }, select: { id: true } });
    if (admins.length) {
      await db.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          type: "STAY",
          title: "اقامتگاه ویرایش‌شده نیازمند بررسی",
          body: "اطلاعات یک اقامتگاه منتشرشده ویرایش شد و برای بررسی مجدد به صف تأیید بازگشت.",
          link: "/admin/listings",
        })),
      });
    }
  }
  return getHostStay(user, id);
}

async function assertStayOwnership(user: SafeUser, id: string) {
  const property = await db.property.findFirst({
    where: { id, hostId: user.id, transactionType: "STAY" },
    select: { id: true },
  });
  if (!property) throw notFound("اقامتگاه در حساب شما یافت نشد");
  return property;
}

function validCalendarDate(s: string) {
  if (!isValidDateStr(s)) return false;
  const parts = s.split("-").map(Number);
  const check = new Date(parts[0], parts[1] - 1, parts[2]);
  return check.getFullYear() === parts[0] && check.getMonth() === parts[1] - 1 && check.getDate() === parts[2];
}

export async function getHostStayCalendar(user: SafeUser, id: string, from?: string, to?: string) {
  await assertStayOwnership(user, id);
  const start = from || todayStr();
  const end = to || addDays(start, 90);
  if (!validCalendarDate(start) || !validCalendarDate(end) || end < start || end > addDays(start, 366)) {
    throw badRequest("بازه تقویم معتبر نیست؛ حداکثر یک سال را انتخاب کنید");
  }
  const days = await db.calendarDay.findMany({
    where: { propertyId: id, date: { gte: start, lte: end } },
    orderBy: { date: "asc" },
  });
  return { propertyId: id, from: start, to: end, days };
}

export async function saveHostStayCalendar(user: SafeUser, id: string, items: CalendarDayInput[]) {
  await expireStaleHolds();
  await assertStayOwnership(user, id);
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_CALENDAR_DAYS) {
    throw badRequest(`در هر درخواست بین ۱ تا ${MAX_CALENDAR_DAYS} روز تقویم قابل ذخیره است`);
  }
  const today = todayStr();
  const unique = new Set<string>();
  const normalized = items.map((item) => {
    if (!validCalendarDate(item.date) || item.date < today || item.date > addDays(today, 366)) {
      throw badRequest("تاریخ تقویم باید از امروز تا حداکثر یک سال آینده باشد");
    }
    if (unique.has(item.date)) throw badRequest("تاریخ تکراری در اطلاعات تقویم وجود دارد");
    unique.add(item.date);
    if (item.price != null && (!Number.isInteger(item.price) || item.price <= 0)) {
      throw badRequest("قیمت اختصاصی هر شب باید عدد صحیح و بیشتر از صفر باشد");
    }
    return {
      propertyId: id,
      date: item.date,
      price: item.price,
      isBlocked: Boolean(item.isBlocked),
      note: item.note?.trim().slice(0, 250) || null,
    };
  });

  const firstDate = normalized.reduce((min, day) => day.date < min ? day.date : min, normalized[0].date);
  const lastDate = normalized.reduce((max, day) => day.date > max ? day.date : max, normalized[0].date);
  const activeBookings = await db.booking.findMany({
    where: {
      propertyId: id,
      status: { in: ACTIVE_STATUSES },
      checkIn: { lte: lastDate },
      checkOut: { gt: firstDate },
    },
    select: { checkIn: true, checkOut: true },
  });
  const reservedDate = normalized.find((day) =>
    activeBookings.some((booking) => day.date >= booking.checkIn && day.date < booking.checkOut),
  );
  if (reservedDate) {
    throw badRequest(`تاریخ ${reservedDate.date} دارای رزرو فعال است و نمی‌توان نرخ یا وضعیت آن را تغییر داد`);
  }

  await db.$transaction(
    normalized.map((day) =>
      db.calendarDay.upsert({
        where: { propertyId_date: { propertyId: id, date: day.date } },
        create: day,
        update: { price: day.price, isBlocked: day.isBlocked, note: day.note },
      }),
    ),
  );
  await audit({ actorId: user.id, action: "STAY_CALENDAR_UPDATE", entity: "Property", entityId: id, meta: { days: normalized.length } });
  return getHostStayCalendar(user, id, firstDate, lastDate);
}

export async function hostStayBookings(user: SafeUser, status?: string) {
  await expireStaleHolds();
  const properties = await db.property.findMany({
    where: { hostId: user.id, transactionType: "STAY" },
    select: { id: true },
  });
  const propertyIds = properties.map((p) => p.id);
  if (!propertyIds.length) return { items: [], total: 0 };
  const allowed = ["ALL", ...Object.values(BOOKING_STATUS)];
  const filter = status && allowed.includes(status) && status !== "ALL" ? status : undefined;
  const items = await db.booking.findMany({
    where: { propertyId: { in: propertyIds }, ...(filter ? { status: filter } : {}) },
    include: {
      property: { select: { id: true, title: true, slug: true } },
      user: { select: { fullName: true, phone: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return { items, total: items.length };
}

// ───────────────────────── Phase 4: host earnings (real aggregates) ─────────────────────────
/**
 * داشبورد درآمد میزبان — همهٔ اعداد از رزروهای واقعی تأییدشده/تکمیل‌شده؛
 * هیچ برآورد جعلی نمایش داده نمی‌شود.
 */
export async function hostEarnings(user: SafeUser) {
  const stays = await db.property.findMany({
    where: {
      OR: [{ hostId: user.id }, { agentId: user.id }],
      transactionType: "STAY",
    },
    select: { id: true },
  });
  const stayIds = stays.map((s) => s.id);

  const [confirmed, pending, monthRows, occupancyNights] = await Promise.all([
    db.booking.aggregate({
      where: { propertyId: { in: stayIds }, status: { in: ["CONFIRMED", "COMPLETED"] } },
      _count: { _all: true },
      _sum: { totalAmount: true, commissionAmount: true, hostPayout: true, nights: true },
    }),
    db.booking.count({
      where: { propertyId: { in: stayIds }, status: { in: ["PENDING_PAYMENT", "PENDING_APPROVAL"] } },
    }),
    db.booking.findMany({
      where: {
        propertyId: { in: stayIds },
        status: { in: ["CONFIRMED", "COMPLETED"] },
        checkIn: { gte: new Date(Date.now() - 200 * 24 * 3600 * 1000).toISOString().slice(0, 10) },
      },
      select: { checkIn: true, hostPayout: true, totalAmount: true, nights: true },
      take: 2000,
    }),
    db.booking.findMany({
      where: {
        propertyId: { in: stayIds },
        status: { in: ["CONFIRMED", "COMPLETED"] },
        checkIn: { gte: new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString().slice(0, 10) },
      },
      select: { nights: true },
      take: 2000,
    }),
  ]);

  // monthly payout breakdown for the last 6 months (by checkIn month)
  const monthly: { month: string; payout: number; bookings: number }[] = [];
  const map = new Map<string, { payout: number; bookings: number }>();
  for (const b of monthRows) {
    const key = (b.checkIn ?? "").slice(0, 7);
    if (!key) continue;
    const cur = map.get(key) ?? { payout: 0, bookings: 0 };
    cur.payout += b.hostPayout;
    cur.bookings += 1;
    map.set(key, cur);
  }
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setMonth(d.getMonth() - i, 1);
    const key = d.toISOString().slice(0, 7);
    const cur = map.get(key) ?? { payout: 0, bookings: 0 };
    monthly.push({ month: key, payout: cur.payout, bookings: cur.bookings });
  }

  const occupancyPct = stayIds.length
    ? Math.min(100, Math.round(
        (occupancyNights.reduce((s, b) => s + b.nights, 0) / (stayIds.length * 90)) * 100
      ))
    : 0;

  return {
    staysCount: stayIds.length,
    confirmedBookings: confirmed._count._all,
    pendingBookings: pending,
    nightsSold: confirmed._sum.nights ?? 0,
    grossTotal: confirmed._sum.totalAmount ?? 0,
    commissionTotal: confirmed._sum.commissionAmount ?? 0,
    payoutTotal: confirmed._sum.hostPayout ?? 0,
    occupancyPct90d: occupancyPct,
    monthly,
  };
}
