import { handler, ok } from "@/server/http";
import * as Stays from "@/server/services/stays";

/** GET /api/stays — real stay search (bookable properties only) with availability */
export const GET = handler(async (req: Request) => {
  const sp = new URL(req.url).searchParams;
  const num = (k: string) => {
    const v = sp.get(k);
    if (v == null || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const arr = (k: string) => {
    const v = sp.get(k);
    if (!v) return undefined;
    const list = v.split(",").map((s) => s.trim()).filter(Boolean);
    return list.length ? list : undefined;
  };
  const bboxRaw = sp.get("bbox");
  let bbox: Stays.StaySearchParams["bbox"];
  if (bboxRaw) {
    const parts = bboxRaw.split(",").map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      bbox = {
        minLat: Math.min(parts[0], parts[1]),
        maxLat: Math.max(parts[0], parts[1]),
        minLng: Math.min(parts[2], parts[3]),
        maxLng: Math.max(parts[2], parts[3]),
      };
    }
  }

  const circleRaw = sp.get("circle");
  let circle: Stays.StaySearchParams["circle"];
  if (circleRaw) {
    const parts = circleRaw.split(",").map(Number);
    if (
      parts.length === 3 && parts.every(Number.isFinite) &&
      parts[0] >= -89.9 && parts[0] <= 89.9 &&
      parts[1] >= -180 && parts[1] <= 180 &&
      parts[2] >= 50 && parts[2] <= 100_000
    ) {
      circle = { lat: parts[0], lng: parts[1], radiusMeters: parts[2] };
    }
  }

  const adults = num("adults") ?? 0;
  const children = num("children") ?? 0;
  const guests = adults + children > 0 ? adults + children : undefined;

  return ok(await Stays.searchStays({
    q: sp.get("q") ?? undefined,
    cityId: sp.get("cityId") ?? undefined,
    regionSlug: sp.get("region") ?? undefined,
    types: arr("types"),
    minPrice: num("minPrice"),
    maxPrice: num("maxPrice"),
    minBedrooms: num("bedrooms"),
    minBathrooms: num("bathrooms"),
    guests,
    amenities: arr("amenities"),
    minRating: num("rating"),
    instantOnly: sp.get("instant") === "1",
    checkIn: sp.get("checkIn") ?? undefined, // Gregorian ISO (client converts Jalali URL params)
    checkOut: sp.get("checkOut") ?? undefined,
    bbox,
    circle,
    sort: (sp.get("sort") as Stays.StaySort) || undefined,
    page: num("page"),
    pageSize: num("pageSize"),
  }));
});
