/**
 * Client-side geocoding helpers.
 *
 * Search strategy — two best-effort layers, both fully optional:
 * 1. PRIMARY — the curated Region database (/api/regions): Persian names,
 *    audited coordinates, real hierarchy paths (typeLabel + path).
 * 2. SECONDARY — the optional Photon proxy (/api/geocode/photon): street-level
 *    Persian addresses; the operator can disable it server-side (PHOTON_BASE_URL="")
 *    and the proxy then degrades to an empty list.
 *
 * Results are merged (Region hits first, duplicate coordinates dropped),
 * cached per input with a TTL, abortable via AbortSignal, and every failure
 * mode returns empty results — maps and forms never depend on geocoding.
 */

export type GeocodeHit = {
  label: string;
  lat: number;
  lng: number;
  /** curated Region row vs Photon (street-level) hit */
  kind: "region" | "photon";
  regionId?: string;
  typeLabel?: string;
  path?: string;
};

type CacheEntry = { at: number; value: GeocodeHit[] };
const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 100;
const REGION_HITS_MAX = 5;
const COORD_KEY_DIGITS = 4; // ≈11m buckets — enough to drop duplicate places

function cacheGet(key: string): GeocodeHit[] | null {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.at < CACHE_TTL_MS) return entry.value;
  if (entry) cache.delete(key);
  return null;
}

function cacheSet(key: string, value: GeocodeHit[]): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
}

function coordKey(hit: { lat: number; lng: number }): string {
  return `${hit.lat.toFixed(COORD_KEY_DIGITS)}:${hit.lng.toFixed(COORD_KEY_DIGITS)}`;
}

type RegionLike = {
  id: string;
  name: string;
  typeLabel?: string;
  path?: string;
  lat: number | null;
  lng: number | null;
};

/** Layer 1 — curated Region database (primary address source). */
async function searchRegions(q: string, signal?: AbortSignal): Promise<GeocodeHit[]> {
  try {
    const response = await fetch(`/api/regions?q=${encodeURIComponent(q)}`, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { items?: RegionLike[] };
    return (data.items ?? [])
      .filter((item) =>
        typeof item?.name === "string" && item.name.trim().length > 0 &&
        item.lat != null && item.lng != null &&
        Number.isFinite(item.lat) && Number.isFinite(item.lng)
      )
      .slice(0, REGION_HITS_MAX)
      .map((item) => ({
        label: item.name,
        lat: item.lat as number,
        lng: item.lng as number,
        kind: "region" as const,
        regionId: item.id,
        typeLabel: item.typeLabel,
        path: item.path,
      }));
  } catch {
    return []; // aborted or unavailable — the map and forms keep working
  }
}

/** Layer 2 — optional Photon street-level search through the server proxy. */
async function searchPhoton(params: string, signal?: AbortSignal): Promise<GeocodeHit[]> {
  try {
    const response = await fetch(`/api/geocode/photon?${params}`, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { items?: GeocodeHit[] };
    return (data.items ?? [])
      .filter((item) =>
        Number.isFinite(item?.lat) && Number.isFinite(item?.lng) && typeof item?.label === "string"
      )
      .map((item) => ({ ...item, kind: "photon" as const }));
  } catch {
    return [];
  }
}

/** Free-text search: Region database first, optional Photon second, deduped. */
export async function geocodeSearchFa(
  query: string,
  options: {
    lat?: number | null;
    lng?: number | null;
    zoom?: number;
    bbox?: string; // "minLng,minLat,maxLng,maxLat"
    limit?: number;
    signal?: AbortSignal;
  } = {},
): Promise<GeocodeHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const photonParams = new URLSearchParams({ q, limit: String(options.limit ?? 8) });
  if (options.lat != null && options.lng != null) {
    photonParams.set("lat", String(options.lat));
    photonParams.set("lon", String(options.lng));
    if (options.zoom != null) photonParams.set("zoom", String(options.zoom));
  }
  if (options.bbox) photonParams.set("bbox", options.bbox);
  const key = `s|${photonParams.toString()}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const [regions, photon] = await Promise.allSettled([
    searchRegions(q, options.signal),
    searchPhoton(photonParams.toString(), options.signal),
  ]);
  if (options.signal?.aborted) return [];

  const regionHits = regions.status === "fulfilled" ? regions.value : [];
  const photonHits = photon.status === "fulfilled" ? photon.value : [];

  // A curated Region beats the same place from Photon — drop the duplicates.
  const seen = new Set(regionHits.map(coordKey));
  const merged = [...regionHits, ...photonHits.filter((hit) => !seen.has(coordKey(hit)))];
  const items = merged.slice(0, options.limit ?? 8);
  cacheSet(key, items);
  return items;
}

/** Reverse geocode a coordinate to a short Persian address label (Photon only). */
export async function reverseGeocodeFa(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<string | null> {
  const params = new URLSearchParams({
    lat: String(Math.round(lat * 1e6) / 1e6),
    lon: String(Math.round(lng * 1e6) / 1e6),
  });
  const key = `r|${params.toString()}`;
  const cached = cacheGet(key);
  if (cached) return cached[0]?.label ?? null;
  const items = await searchPhoton(params.toString(), signal);
  cacheSet(key, items);
  return items[0]?.label ?? null;
}
