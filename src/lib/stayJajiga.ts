/**
 * منطق خالص صفحه نتایج «اجاره روزانه ویلا» — سبک ججیگا (jajiga.com/s/cottage)
 *
 * ماژول خالص (بدون "use client" و بدون وابستگی به React) تا هم از ویو، هم از
 * اسکریپت‌های تست قابل اجرا باشد. همه اعداد از داده واقعی API می‌آیند؛ هیچ
 * تخفیف یا عددی جعل نمی‌شود:
 * - تخفیف فقط وقتی محاسبه می‌شود که مهمان تاریخ انتخاب کرده باشد و ميانگین
 *   شب واقعی (قیمت‌های تقویم میزبان) از قیمت پایه کمتر باشد.
 * - «جستجوهای مرتبط» فقط از منطقه‌های واقعی دارای آگهی + انواع و امکانات
 *   واقعی دیتابیس ساخته می‌شود.
 */

import type { StayCardT } from "@/lib/api";
import type { RegionNodeT } from "@/lib/api";
import { STAY_TYPES_FA } from "@/lib/stayConstants";

// ───────────────────────── قیمت ─────────────────────────

/** قیمت مؤثر هر شب کارت: میانگین واقعی اقامت انتخابی یا قیمت پایه */
export function effectiveNightly(p: StayCardT): number {
  if (p.stay && p.stay.nights > 0 && p.stay.baseAmount > 0) {
    return Math.round(p.stay.baseAmount / p.stay.nights);
  }
  return p.basePrice > 0 ? p.basePrice : 0;
}

/**
 * درصد تخفیف واقعی کارت — فقط وقتی تاریخ انتخاب شده و میزبان شب‌های
 * ارزان‌تر در تقویم ثبت کرده باشد. در غیر این صورت ۰ (بدون تخفیف جعلی).
 */
export function stayDiscountPct(p: StayCardT): number {
  if (!p.stay || p.stay.nights <= 0 || p.basePrice <= 0) return 0;
  const avg = Math.round(p.stay.baseAmount / p.stay.nights);
  if (avg <= 0 || avg >= p.basePrice) return 0;
  return Math.round((1 - avg / p.basePrice) * 100);
}

export type StayPriceRange = { min: number | null; max: number | null };

/** کمترین/بیشترین قیمت شبانه بین کارت‌های نمایش‌داده‌شده (برای تیتر ججیگا) */
export function stayPriceRange(items: StayCardT[]): StayPriceRange {
  const prices = (items ?? []).map(effectiveNightly).filter((n) => n > 0);
  if (!prices.length) return { min: null, max: null };
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

/** «۸ مهمان | ۳ اتاق | ۱ سرویس بهداشتی» — خط ظرفیت کارت ججیگا */
export function stayCapacityLine(p: Pick<StayCardT, "capacity" | "bedrooms" | "bathrooms">): string {
  const fa = (n: number) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
  return `${fa(p.capacity)} مهمان | ${fa(p.bedrooms)} اتاق | ${fa(p.bathrooms)} سرویس بهداشتی`;
}

// ───────────────────────── چیپ‌های فیلتر فعال ─────────────────────────

export type StayFilterPatch = {
  types?: string[];
  bedrooms?: number | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  amenities?: string[];
  rating?: number | null;
  instant?: boolean;
};

export type StayActiveChip = {
  key: string;
  label: string;
  /** پچ فیلترها هنگام حذف چیپ (null = بدون تغییر فیلترها) */
  patch: StayFilterPatch | null;
  /** پاک‌کردن تاریخ‌ها */
  clearDates?: boolean;
  /** پاک‌کردن نفرات */
  clearGuests?: boolean;
  /** بازگشت از صفحه مقصد به «همه مقاصد» (/stay) */
  clearDestination?: boolean;
};

export function activeStayChips(opts: {
  filters: StayFilterPatch;
  datesLabel?: string;
  guestsTotal?: number;
  regionName?: string | null;
  amenityNames?: Map<string, string>;
}): StayActiveChip[] {
  const { filters: f, datesLabel, guestsTotal = 0, regionName, amenityNames } = opts;
  const chips: StayActiveChip[] = [];

  if (regionName) {
    chips.push({ key: "destination", label: `مقصد: ${regionName}`, patch: null, clearDestination: true });
  }
  if (datesLabel) {
    chips.push({ key: "dates", label: `تاریخ: ${datesLabel}`, patch: null, clearDates: true });
  }
  if (guestsTotal > 0) {
    const fa = (n: number) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
    chips.push({ key: "guests", label: `${fa(guestsTotal)} مهمان`, patch: null, clearGuests: true });
  }
  if (f.minPrice != null || f.maxPrice != null) {
    chips.push({ key: "price", label: "قیمت", patch: { minPrice: null, maxPrice: null } });
  }
  for (const t of f.types ?? []) {
    const label = STAY_TYPES_FA[t] ?? t;
    chips.push({ key: `type:${t}`, label, patch: { types: (f.types ?? []).filter((x) => x !== t) } });
  }
  if (f.bedrooms != null) {
    chips.push({ key: "bedrooms", label: "اتاق خواب", patch: { bedrooms: null } });
  }
  for (const a of f.amenities ?? []) {
    const label = amenityNames?.get(a) ?? a;
    chips.push({ key: `amenity:${a}`, label, patch: { amenities: (f.amenities ?? []).filter((x) => x !== a) } });
  }
  if (f.rating != null) {
    chips.push({ key: "rating", label: "امتیاز", patch: { rating: null } });
  }
  if (f.instant) {
    chips.push({ key: "instant", label: "رزرو فوری", patch: { instant: false } });
  }
  return chips;
}

// ───────────────────────── جستجوهای مرتبط ─────────────────────────

export type RelatedSearch = { label: string; href: string; count?: number };

/** کلیدهای امکانات پرطرفدار برای لینک‌های مرتبط (فقط اگر در دیتابیس موجود باشند) */
export const POPULAR_AMENITY_KEYS = ["pool", "jacuzzi", "parking", "bbq", "garden"] as const;

export function buildRelatedSearches(opts: {
  placeName?: string | null;
  regions: RegionNodeT[];
  amenities: { key: string; name: string }[];
  maxItems?: number;
}): RelatedSearch[] {
  const { placeName, regions, amenities, maxItems = 12 } = opts;
  const out: RelatedSearch[] = [];

  // ۱) مقصدهای واقعی دارای آگهی (با تعداد واقعی) — مثل «اجاره کلبه در فومن (۹۶)»
  const withCount = (regions ?? [])
    .filter((r) => r.isActive && r.name && r.name !== placeName)
    .map((r) => ({ r, count: (r.totalCount ?? 0) > 0 ? r.totalCount : (r.count ?? 0) }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  for (const { r, count } of withCount) {
    out.push({
      label: `اجاره روزانه ویلا در ${r.name}`,
      href: `/stay/${encodeURIComponent(r.nameEn)}`,
      count,
    });
  }

  // ۲) انواع اقامتگاه واقعی
  for (const [key, label] of Object.entries(STAY_TYPES_FA)) {
    out.push({ label: `اجاره ${label}`, href: `/stay?types=${encodeURIComponent(key)}` });
  }

  // ۳) امکانات واقعی پرطرفدار
  for (const key of POPULAR_AMENITY_KEYS) {
    const hit = (amenities ?? []).find((a) => a.key === key);
    if (hit) out.push({ label: `اجاره ویلا با ${hit.name}`, href: `/stay?amenities=${encodeURIComponent(key)}` });
  }

  return out.slice(0, maxItems);
}
