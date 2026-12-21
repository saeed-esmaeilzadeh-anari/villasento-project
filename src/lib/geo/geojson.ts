/**
 * GeoJSON polygon validation + geodesic area for property boundaries.
 *
 * Isomorphic (server + client) and dependency-free. A user-drawn boundary is
 * an APPROXIMATE sketch, never an official cadastral boundary — validation
 * exists to keep malformed, oversized or impossible geometry out of the DB.
 */

export type LatLng = { lat: number; lng: number };
export type LngLatRing = [number, number][]; // [lng, lat] pairs (GeoJSON order)

export const BOUNDARY_LIMITS = {
  /** Serialized JSON size cap — protects SQLite row size and request payloads. */
  maxSerializedChars: 8000,
  /** Exterior ring positions (closed ring: first == last, so min is 4). */
  minRingPositions: 4,
  maxRingPositions: 200,
  maxHoles: 4,
  maxHolePositions: 60,
} as const;

export type ValidatedPolygon = {
  ring: LngLatRing; // closed exterior ring, rounded coordinates
  holes: LngLatRing[];
  areaM2: number; // geodesic area (exterior − holes), ≥ 0
};

export type PolygonValidationResult =
  | { ok: true; polygon: ValidatedPolygon; warnings: string[] }
  | { ok: false; error: string };

const EARTH_RADIUS_M = 6378137; // WGS-84 semi-major axis

const toRad = (deg: number): number => (deg * Math.PI) / 180;

function isFiniteCoords(ring: unknown): ring is LngLatRing {
  return Array.isArray(ring)
    && ring.length > 0
    && ring.every((p) => Array.isArray(p)
      && p.length === 2
      && Number.isFinite(p[0])
      && Number.isFinite(p[1]));
}

function isClosed(ring: LngLatRing): boolean {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

function inCoordinateRanges(ring: LngLatRing): boolean {
  return ring.every(([lng, lat]) => lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90);
}

function checkRing(ring: LngLatRing, maxPositions: number, isHole: boolean): string | null {
  if (!isClosed(ring)) return "حلقهٔ چندضلعی بسته نیست (نقطهٔ اول و آخر باید یکی باشند)";
  if (ring.length < BOUNDARY_LIMITS.minRingPositions) return "چندضلعی حداقل به ۳ رأس نیاز دارد";
  if (ring.length > maxPositions) return `حداکثر ${maxPositions} رأس مجاز است`;
  if (!inCoordinateRanges(ring)) {
    return isHole ? "مختصات حفره خارج از محدوده مجاز است" : "مختصات خارج از محدوده مجاز است";
  }
  return null;
}

/** Orientation test for three points (lng/lat plane, small areas). */
function orient(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Proper segment intersection test — adjacent segments share endpoints and are allowed. */
function segmentsProperlyIntersect(
  p1: [number, number], p2: [number, number],
  q1: [number, number], q2: [number, number],
): boolean {
  const d1 = orient(q1, q2, p1);
  const d2 = orient(q1, q2, p2);
  const d3 = orient(p1, p2, q1);
  const d4 = orient(p1, p2, q2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))
    && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function hasSelfIntersection(ring: LngLatRing): boolean {
  const n = ring.length; // closed: last == first
  const seg = (i: number): [[number, number], [number, number]] => [ring[i], ring[(i + 1) % n]];
  for (let i = 0; i < n; i++) {
    const [a1, a2] = seg(i);
    for (let j = i + 2; j < n; j++) {
      // skip adjacent segments (they legally share a vertex)
      if (j === n - 1 && i === 0) continue;
      const [b1, b2] = seg(j);
      if (segmentsProperlyIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

/**
 * Geodesic polygon area (Chamberlain & Duquette, same method as Turf.js).
 * Input ring in degrees, GeoJSON [lng, lat] order, closed or open.
 * Returns square meters, always ≥ 0.
 */
export function geodesicRingAreaM2(ring: LngLatRing): number {
  const n = ring.length;
  if (n < 3) return 0;
  const closed = isClosed(ring) ? ring : ([...ring, ring[0]] as LngLatRing);
  const count = closed.length;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const [lng1, lat1] = closed[i];
    const [lng2, lat2] = closed[(i + 1) % count];
    total += (toRad(lng2) - toRad(lng1)) * (2 + Math.sin(toRad(lat1)) + Math.sin(toRad(lat2)));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

const roundCoord = (v: number): number => Math.round(v * 1e6) / 1e6;

function normalizeRing(ring: LngLatRing): LngLatRing {
  return ring.map(([lng, lat]) => [roundCoord(lng), roundCoord(lat)] as [number, number]);
}

/**
 * Validate a serialized boundary (JSON string) or an already-parsed object.
 * Normalized output is safe to persist: rounded coordinates, closed rings.
 */
export function validateBoundaryPolygon(raw: unknown): PolygonValidationResult {
  if (typeof raw === "string") {
    if (raw.trim().length === 0) return { ok: false, error: "متن محدوده خالی است" };
    if (raw.length > BOUNDARY_LIMITS.maxSerializedChars) {
      return { ok: false, error: "حجم دادهٔ محدوده بیش از حد مجاز است" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: "قالب GeoJSON نامعتبر است" };
    }
    return validateBoundaryPolygon(parsed);
  }

  if (!raw || typeof raw !== "object") return { ok: false, error: "قالب GeoJSON نامعتبر است" };
  const obj = raw as { type?: unknown; coordinates?: unknown };
  if (obj.type !== "Polygon" || !Array.isArray(obj.coordinates) || obj.coordinates.length === 0) {
    return { ok: false, error: "نوع هندسه باید Polygon با یک حلقهٔ بیرونی باشد" };
  }

  const warnings: string[] = [];
  if (obj.coordinates.length - 1 > BOUNDARY_LIMITS.maxHoles) {
    return { ok: false, error: `حداکثر ${BOUNDARY_LIMITS.maxHoles} حفره مجاز است` };
  }

  const exteriorRaw = obj.coordinates[0];
  if (!isFiniteCoords(exteriorRaw)) return { ok: false, error: "مختصات حلقهٔ بیرونی نامعتبر است" };
  const exteriorError = checkRing(exteriorRaw, BOUNDARY_LIMITS.maxRingPositions, false);
  if (exteriorError) return { ok: false, error: exteriorError };
  if (hasSelfIntersection(exteriorRaw)) {
    return { ok: false, error: "خطوط مرز با یکدیگر تلاقی دارند؛ مرز ساده و بدون تلاقی بکشید" };
  }

  const holes: LngLatRing[] = [];
  for (let i = 1; i < obj.coordinates.length; i++) {
    const holeRaw = obj.coordinates[i];
    if (!isFiniteCoords(holeRaw)) return { ok: false, error: "مختصات حفره نامعتبر است" };
    const holeError = checkRing(holeRaw, BOUNDARY_LIMITS.maxHolePositions, true);
    if (holeError) return { ok: false, error: holeError };
    holes.push(normalizeRing(holeRaw));
  }

  const ring = normalizeRing(exteriorRaw);
  const exteriorArea = geodesicRingAreaM2(ring);
  const holesArea = holes.reduce((sum, hole) => sum + geodesicRingAreaM2(hole), 0);
  const areaM2 = Math.max(0, Math.round((exteriorArea - holesArea) * 10) / 10);
  if (areaM2 < 1) warnings.push("مساحت محدوده بسیار کوچک است؛ برای دقت بیشتر بزرگ‌نمایی کنید و دوباره بکشید");

  return { ok: true, polygon: { ring, holes, areaM2 }, warnings };
}

/** Compact public form for API payloads/views: [{lat,lng}, ...] without the closing point. */
export function polygonToLatLngList(ring: LngLatRing): LatLng[] {
  const body = isClosed(ring) ? ring.slice(0, -1) : ring;
  return body.map(([lng, lat]) => ({ lat, lng }));
}

export function latLngListToPolygonJson(points: LatLng[]): string {
  const ring: LngLatRing = points.map((p) => [p.lng, p.lat] as [number, number]);
  if (ring.length >= 3) ring.push([ring[0][0], ring[0][1]]); // close
  return JSON.stringify({ type: "Polygon", coordinates: [ring] });
}

/** Parse a stored Polygon JSON into an open point list for editors/views. */
export function parsePolygonJsonToPoints(json: string | null | undefined): LatLng[] | null {
  if (!json || typeof json !== "string") return null;
  try {
    const parsed = JSON.parse(json) as { type?: unknown; coordinates?: unknown };
    if (parsed?.type !== "Polygon" || !Array.isArray(parsed.coordinates) || !Array.isArray(parsed.coordinates[0])) {
      return null;
    }
    return polygonToLatLngList(parsed.coordinates[0] as LngLatRing);
  } catch {
    return null;
  }
}

/** Parse stored Polygon JSON into a GeoJSON ring for MapView boundary overlays. */
export function parsePolygonJsonToRing(json: string | null | undefined): LngLatRing | null {
  const points = parsePolygonJsonToPoints(json);
  return points ? points.map((p) => [p.lng, p.lat] as [number, number]) : null;
}

/** Format m² → readable Persian string: "۱۲٬۵۰۰ متر مربع (۱٫۲۵ هکتار)". */
export function formatAreaFa(areaM2: number, faNum: (n: number | string) => string): string {
  const rounded = Math.round(areaM2);
  const m2 = faNum(rounded.toLocaleString("en-US").replace(/,/g, "٬"));
  if (areaM2 >= 10000) {
    const ha = Math.round((areaM2 / 10000) * 100) / 100;
    return `${m2} متر مربع (${faNum(ha)} هکتار)`;
  }
  return `${m2} متر مربع`;
}
