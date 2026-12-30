/**
 * قرارداد URL بخش اقامتگاه‌ها — ماژول خالص (بدون "use client")
 * تا هم از Server Components و هم از Client Components قابل استفاده باشد.
 * تاریخ‌ها در URL به فرمت جاباما (jYYYY-MM-DD) و در منطق داخلی ISO می‌باشند.
 */

import { isoToJalaliStr, jalaliStrToISO, isJalaliStr } from "@/lib/fa";
import { STAY_TYPES_FA } from "@/lib/stayConstants";

/** تبدیل پارامترهای شمسی URL به ISO (ISO مستقیم هم پذیرفته می‌شود) */
export function stayUrlDatesToISO(sp: URLSearchParams): { checkIn: string; checkOut: string } {
  const rawIn = sp.get("checkIn");
  const rawOut = sp.get("checkOut");
  const checkIn = rawIn ? (isJalaliStr(rawIn) ? jalaliStrToISO(rawIn) : rawIn) : "";
  const checkOut = rawOut ? (isJalaliStr(rawOut) ? jalaliStrToISO(rawOut) : rawOut) : "";
  return { checkIn, checkOut };
}

export type StayFilterStateShared = {
  types: string[];
  bedrooms: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  amenities: string[];
  rating: number | null;
  instant: boolean;
};

export type StayQueryState = {
  checkIn: string; // ISO
  checkOut: string; // ISO
  adults: number;
  children: number;
  filters: StayFilterStateShared;
  sort: string;
  mode: "list" | "map";
  page: number;
};

const STAY_SORT_VALUES = ["NEWEST", "PRICE_ASC", "PRICE_DESC", "RATING", "MOST_VIEWED"];

/** URL (شمسی) → state (ISO) — قرارداد جاباما */
export function parseStayUrl(sp: URLSearchParams): StayQueryState {
  const { checkIn, checkOut } = stayUrlDatesToISO(sp);
  const validRange = !!(checkIn && checkOut && checkIn < checkOut);
  const num = (k: string): number | null => {
    const v = sp.get(k);
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const csv = (k: string): string[] => (sp.get(k) ? sp.get(k)!.split(",").filter(Boolean) : []);
  let mode: "list" | "map" = "list";
  if (sp.get("mode") === "map") mode = "map";
  return {
    checkIn: validRange ? checkIn : "",
    checkOut: validRange ? checkOut : "",
    adults: Math.min(20, Math.max(0, Number(sp.get("adults")) || 0)),
    children: Math.min(20, Math.max(0, Number(sp.get("children")) || 0)),
    filters: {
      types: csv("types").filter((t) => t in STAY_TYPES_FA),
      bedrooms: num("bedrooms"),
      minPrice: num("minPrice"),
      maxPrice: num("maxPrice"),
      amenities: csv("amenities"),
      rating: num("rating"),
      instant: sp.get("instant") === "1",
    },
    sort: STAY_SORT_VALUES.includes(sp.get("sort") ?? "") ? sp.get("sort")! : "NEWEST",
    mode,
    page: Math.max(1, Number(sp.get("page")) || 1),
  };
}

/** state → URL (تاریخ‌ها شمسی) */
export function stayUrlFromState(s: StayQueryState): string {
  const sp = new URLSearchParams();
  if (s.checkIn && s.checkOut) {
    const jIn = isoToJalaliStr(s.checkIn);
    const jOut = isoToJalaliStr(s.checkOut);
    if (jIn && jOut) { sp.set("checkIn", jIn); sp.set("checkOut", jOut); }
  }
  if (s.adults > 0) sp.set("adults", String(s.adults));
  if (s.children > 0) sp.set("children", String(s.children));
  const f = s.filters;
  if (f.types.length) sp.set("types", f.types.join(","));
  if (f.bedrooms) sp.set("bedrooms", String(f.bedrooms));
  if (f.minPrice != null) sp.set("minPrice", String(f.minPrice));
  if (f.maxPrice != null) sp.set("maxPrice", String(f.maxPrice));
  if (f.amenities.length) sp.set("amenities", f.amenities.join(","));
  if (f.rating) sp.set("rating", String(f.rating));
  if (f.instant) sp.set("instant", "1");
  if (s.sort && s.sort !== "NEWEST") sp.set("sort", s.sort);
  if (s.mode !== "list") sp.set("mode", s.mode);
  if (s.page > 1) sp.set("page", String(s.page));
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export type StayScope = { cityId?: string; region?: string };

/** state → query API (ISO) — همیشه شامل محدوده واقعی صفحه (cityId/region) */
export function buildStayApiQuery(s: StayQueryState, bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null, scope?: StayScope, circle?: { center: [number, number]; radiusMeters: number } | null): string {
  const sp = new URLSearchParams();
  if (s.checkIn && s.checkOut) { sp.set("checkIn", s.checkIn); sp.set("checkOut", s.checkOut); }
  if (s.adults > 0) sp.set("adults", String(s.adults));
  if (s.children > 0) sp.set("children", String(s.children));
  const f = s.filters;
  if (f.types.length) sp.set("types", f.types.join(","));
  if (f.bedrooms) sp.set("bedrooms", String(f.bedrooms));
  if (f.minPrice != null) sp.set("minPrice", String(f.minPrice));
  if (f.maxPrice != null) sp.set("maxPrice", String(f.maxPrice));
  if (f.amenities.length) sp.set("amenities", f.amenities.join(","));
  if (f.rating) sp.set("rating", String(f.rating));
  if (f.instant) sp.set("instant", "1");
  if (s.sort && s.sort !== "NEWEST") sp.set("sort", s.sort);
  if (s.page > 1) sp.set("page", String(s.page));
  if (bbox) sp.set("bbox", [bbox.minLat, bbox.maxLat, bbox.minLng, bbox.maxLng].map((n) => n.toFixed(6)).join(","));
  if (circle) sp.set("circle", [circle.center[1], circle.center[0], circle.radiusMeters].map((n) => String(Math.round(n * 100) / 100)).join(","));
  sp.set("pageSize", "12");
  if (scope?.cityId) sp.set("cityId", scope.cityId);
  if (scope?.region) sp.set("region", scope.region);
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}
