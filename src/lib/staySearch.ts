/**
 * Stay search — URL state architecture (single source of truth).
 *
 * Contract (search-results page #/stays):
 *  - ALL search state lives in the hash query string → every view is a
 *    shareable URL; refresh and back/forward restore the exact state.
 *  - DATES: the URL carries JALALI dates (Persian calendar, e.g.
 *    `checkIn=1405-09-03&checkOut=1405-09-19`) because the user reads and
 *    shares Persian dates. Internal logic and every API/DB call use
 *    Gregorian ISO "YYYY-MM-DD" strings (the storage contract of
 *    Booking/CalendarDay). Conversion happens ONLY here and is pure integer
 *    arithmetic (jalaali-js) — no Date/timezone rounding → no off-by-one.
 *  - Invalid input is never trusted: malformed/out-of-range Jalali dates are
 *    dropped, `checkOut <= checkIn` is auto-corrected to `checkIn + 1 night`,
 *    past ranges are dropped entirely.
 */

import { toJalaali, toGregorian, isValidJalaaliDate } from "jalaali-js";

// ───────────────────────── Gregorian ISO helpers (pure) ─────────────────────────

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function gregorianISO(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** Parse a Gregorian ISO string into local-midnight Date (server dates.ts contract) */
function gParts(s: string): { y: number; m: number; d: number } | null {
  const mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!mt) return null;
  const y = Number(mt[1]);
  const m = Number(mt[2]);
  const d = Number(mt[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  // reject impossible dates like 2026-02-30 via Date round-trip
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return { y, m, d };
}

export function isValidGregorian(s: string): boolean {
  return gParts(s) != null;
}

/** Today as Gregorian ISO (local timezone — same convention as server dates.ts) */
export function todayGregorian(): string {
  const t = new Date();
  return gregorianISO(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

export function addDaysGregorian(s: string, n: number): string {
  const p = gParts(s);
  if (!p) return s;
  const dt = new Date(p.y, p.m - 1, p.d + n);
  return gregorianISO(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

/** Whole nights of a stay: checkOut - checkIn (>= 0) */
export function nightsBetween(checkIn: string, checkOut: string): number {
  const a = gParts(checkIn);
  const b = gParts(checkOut);
  if (!a || !b) return 0;
  return Math.round(
    (new Date(b.y, b.m - 1, b.d).getTime() - new Date(a.y, a.m - 1, a.d).getTime()) / 86400000
  );
}

// ───────────────────────── Jalali ↔ Gregorian (pure) ─────────────────────────

/** "1405-09-03" → "2026-11-22" (null when malformed / not a real Jalali date) */
export function jalaliToGregorian(j: string): string | null {
  const mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(j.trim());
  if (!mt) return null;
  const jy = Number(mt[1]);
  const jm = Number(mt[2]);
  const jd = Number(mt[3]);
  if (!isValidJalaaliDate(jy, jm, jd)) return null;
  const g = toGregorian(jy, jm, jd);
  return gregorianISO(g.gy, g.gm, g.gd);
}

/** "2026-11-22" → "1405-09-03" (null when malformed) */
export function gregorianToJalali(g: string): string | null {
  const p = gParts(g);
  if (!p) return null;
  const j = toJalaali(p.y, p.m, p.d);
  return `${j.jy}-${pad2(j.jm)}-${pad2(j.jd)}`;
}

// ───────────────────────── Query state model ─────────────────────────

export const STAY_SORTS = ["RELEVANCE", "PRICE_ASC", "PRICE_DESC", "RATING", "NEWEST"] as const;
export type StaySort = (typeof STAY_SORTS)[number];

export const STAY_MAX_NIGHTS = 60;

export type StayQuery = {
  /** Region scope — Latin slug of the real Region row (or its id) */
  region: string;
  /** Legacy geographic selects (still real DB ids) */
  provinceId: string;
  cityId: string;
  areaId: string;
  /** Gregorian ISO internally; JALALI in the URL */
  checkIn: string;
  checkOut: string;
  /** total guests (capacity filter), 0 = any */
  guests: number;
  minPrice: number | null;
  maxPrice: number | null;
  types: string[];
  bedrooms: number | null;
  bathrooms: number | null;
  amenities: string[];
  /** minimum average rating: 3 | 3.5 | 4 | 4.5 (null = any) */
  rating: number | null;
  sort: StaySort;
  mode: "list" | "map";
  page: number;
  /** active "search this area" bounds: "minLat,maxLat,minLng,maxLng" */
  bbox: string | null;
  /** map viewport memory (map mode only) so refresh keeps the view */
  mapLat: number | null;
  mapLng: number | null;
  mapZoom: number | null;
  q: string;
};

export const STAY_DEFAULTS: StayQuery = {
  region: "",
  provinceId: "",
  cityId: "",
  areaId: "",
  checkIn: "",
  checkOut: "",
  guests: 0,
  minPrice: null,
  maxPrice: null,
  types: [],
  bedrooms: null,
  bathrooms: null,
  amenities: [],
  rating: null,
  sort: "RELEVANCE",
  mode: "list",
  page: 1,
  bbox: null,
  mapLat: null,
  mapLng: null,
  mapZoom: null,
  q: "",
};

/**
 * Normalize a pair of dates into the canonical stay range:
 *  - invalid/malformed dates are dropped ("" returned)
 *  - checkIn in the past → the whole range is dropped
 *  - checkOut MISSING → kept empty (a range selection is in progress — the
 *    user is still picking; never auto-invent a checkout)
 *  - checkOut present but ≤ checkIn → auto-corrected to checkIn + 1 night
 *  - stays longer than STAY_MAX_NIGHTS are clipped to STAY_MAX_NIGHTS
 */
export function normalizeStayDates(checkIn: string, checkOut: string): { checkIn: string; checkOut: string } {
  const ci = jalaliOrGregorianToISO(checkIn);
  const co = jalaliOrGregorianToISO(checkOut);
  if (!ci) return { checkIn: "", checkOut: "" };
  if (ci < todayGregorian()) return { checkIn: "", checkOut: "" };
  if (!co) return { checkIn: ci, checkOut: "" };
  let out = co > ci ? co : addDaysGregorian(ci, 1);
  if (nightsBetween(ci, out) > STAY_MAX_NIGHTS) out = addDaysGregorian(ci, STAY_MAX_NIGHTS);
  return { checkIn: ci, checkOut: out };
}

/** Accepts BOTH Jalali and Gregorian date strings (URL may carry either); returns Gregorian ISO or "" */
export function jalaliOrGregorianToISO(s: string | null | undefined): string {
  if (!s) return "";
  const v = s.trim();
  if (!v) return "";
  // Jalali if the year is 1300..1500, Gregorian if 1900..2200
  const year = Number(v.slice(0, 4));
  if (year >= 1300 && year < 1600) return jalaliToGregorian(v) ?? "";
  return isValidGregorian(v) ? v : "";
}

function numParam(v: string | null): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function listParam(v: string | null): string[] {
  if (!v) return [];
  return v.split(",").map((x) => x.trim()).filter(Boolean);
}

function intClamp(v: string | null, min: number, max: number): number {
  const n = numParam(v);
  if (n == null) return 0;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Hash-query params → StayQuery (lenient: bad values fall back to defaults) */
export function parseStayQuery(sp: URLSearchParams): StayQuery {
  const q: StayQuery = { ...STAY_DEFAULTS, types: [], amenities: [] };
  q.region = (sp.get("region") ?? "").trim();
  q.provinceId = (sp.get("provinceId") ?? "").trim();
  q.cityId = (sp.get("cityId") ?? "").trim();
  q.areaId = (sp.get("areaId") ?? "").trim();
  const dates = normalizeStayDates(sp.get("checkIn") ?? "", sp.get("checkOut") ?? "");
  q.checkIn = dates.checkIn;
  q.checkOut = dates.checkOut;
  q.guests = intClamp(sp.get("guests"), 0, 30);
  q.minPrice = numParam(sp.get("minPrice"));
  q.maxPrice = numParam(sp.get("maxPrice"));
  if (q.minPrice != null && q.minPrice < 0) q.minPrice = null;
  if (q.maxPrice != null && q.maxPrice < 0) q.maxPrice = null;
  if (q.minPrice != null && q.maxPrice != null && q.minPrice > q.maxPrice) {
    const t = q.minPrice;
    q.minPrice = q.maxPrice;
    q.maxPrice = t;
  }
  q.types = listParam(sp.get("types"));
  q.bedrooms = numParam(sp.get("bedrooms"));
  q.bathrooms = numParam(sp.get("bathrooms"));
  q.amenities = listParam(sp.get("amenities")).slice(0, 20);
  const r = numParam(sp.get("rating"));
  q.rating = r != null && r >= 1 && r <= 5 ? r : null;
  const sort = (sp.get("sort") ?? "").toUpperCase() as StaySort;
  q.sort = (STAY_SORTS as readonly string[]).includes(sort) ? sort : "RELEVANCE";
  q.mode = sp.get("mode") === "map" ? "map" : "list";
  q.page = intClamp(sp.get("page"), 1, 9999) || 1;
  const bbox = (sp.get("bbox") ?? "").trim();
  q.bbox =
    bbox && bbox.split(",").every((x) => Number.isFinite(Number(x))) && bbox.split(",").length === 4
      ? bbox
      : null;
  q.mapLat = numParam(sp.get("mapLat"));
  q.mapLng = numParam(sp.get("mapLng"));
  const z = numParam(sp.get("mapZoom"));
  q.mapZoom = z != null && z >= 3 && z <= 19 ? z : null;
  q.q = (sp.get("q") ?? "").trim().slice(0, 80);
  return q;
}

/** StayQuery → URL params. DATES ARE SERIALIZED AS JALALI (the shareable format). */
export function stayQueryToParams(q: StayQuery): URLSearchParams {
  const sp = new URLSearchParams();
  if (q.region) sp.set("region", q.region);
  if (q.provinceId) sp.set("provinceId", q.provinceId);
  if (q.cityId) sp.set("cityId", q.cityId);
  if (q.areaId) sp.set("areaId", q.areaId);
  if (q.checkIn) {
    const jIn = gregorianToJalali(q.checkIn);
    if (jIn) sp.set("checkIn", jIn);
    const jOut = gregorianToJalali(q.checkOut);
    if (jOut) sp.set("checkOut", jOut);
  }
  if (q.guests > 0) sp.set("guests", String(q.guests));
  if (q.minPrice != null) sp.set("minPrice", String(q.minPrice));
  if (q.maxPrice != null) sp.set("maxPrice", String(q.maxPrice));
  if (q.types.length) sp.set("types", q.types.join(","));
  if (q.bedrooms != null) sp.set("bedrooms", String(q.bedrooms));
  if (q.bathrooms != null) sp.set("bathrooms", String(q.bathrooms));
  if (q.amenities.length) sp.set("amenities", q.amenities.join(","));
  if (q.rating != null) sp.set("rating", String(q.rating));
  if (q.sort !== "RELEVANCE") sp.set("sort", q.sort);
  if (q.mode !== "list") sp.set("mode", q.mode);
  if (q.page > 1) sp.set("page", String(q.page));
  if (q.bbox) sp.set("bbox", q.bbox);
  if (q.mode === "map" && q.mapLat != null && q.mapLng != null && q.mapZoom != null) {
    sp.set("mapLat", q.mapLat.toFixed(5));
    sp.set("mapLng", q.mapLng.toFixed(5));
    sp.set("mapZoom", String(Math.round(q.mapZoom)));
  }
  if (q.q) sp.set("q", q.q);
  return sp;
}

/** StayQuery → API query string (dates go out as GREGORIAN ISO for the server) */
export function stayQueryToApiParams(q: StayQuery, opts?: { pageSize?: number }): string {
  const sp = new URLSearchParams();
  if (q.region) sp.set("region", q.region);
  if (q.provinceId) sp.set("provinceId", q.provinceId);
  if (q.cityId) sp.set("cityId", q.cityId);
  if (q.areaId) sp.set("areaId", q.areaId);
  if (q.checkIn && q.checkOut) {
    sp.set("checkIn", q.checkIn);
    sp.set("checkOut", q.checkOut);
  }
  if (q.guests > 0) sp.set("guests", String(q.guests));
  if (q.minPrice != null) sp.set("minPrice", String(q.minPrice));
  if (q.maxPrice != null) sp.set("maxPrice", String(q.maxPrice));
  if (q.types.length) sp.set("types", q.types.join(","));
  if (q.bedrooms != null) sp.set("bedrooms", String(q.bedrooms));
  if (q.bathrooms != null) sp.set("bathrooms", String(q.bathrooms));
  if (q.amenities.length) sp.set("amenities", q.amenities.join(","));
  if (q.rating != null) sp.set("rating", String(q.rating));
  if (q.sort !== "RELEVANCE") sp.set("sort", q.sort);
  if (q.q) sp.set("q", q.q);
  if (q.bbox) sp.set("bbox", q.bbox);
  if (q.page > 1) sp.set("page", String(q.page));
  if (opts?.pageSize) sp.set("pageSize", String(opts.pageSize));
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Full shareable hash path: "/stays?checkIn=1405-09-03&checkOut=1405-09-19&..." */
export function stayQueryToPath(q: StayQuery): string {
  const s = stayQueryToParams(q).toString();
  return s ? `/stays?${s}` : "/stays";
}

/** Count of active non-default filter dimensions (for the filter badge + chips) */
export function activeFilterCount(q: StayQuery): number {
  let n = 0;
  if (q.guests > 0) n++;
  if (q.minPrice != null || q.maxPrice != null) n++;
  if (q.types.length) n++;
  if (q.bedrooms != null) n++;
  if (q.bathrooms != null) n++;
  if (q.amenities.length) n++;
  if (q.rating != null) n++;
  if (q.provinceId || q.cityId || q.areaId) n++;
  if (q.bbox) n++;
  if (q.q) n++;
  return n;
}
