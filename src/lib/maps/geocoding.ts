/**
 * Client-side geocoding helpers (via the server proxy /api/geocode/photon).
 *
 * The curated Region database (/api/regions) is the PRIMARY address source;
 * these helpers are the optional secondary layer for free-text Persian
 * address search and reverse geocoding. All calls are debounced/cancellable
 * by the caller, cached per input, and degrade to empty results — the map
 * and forms never depend on geocoding being available.
 */

export type GeocodeHit = { label: string; lat: number; lng: number };

type CacheEntry = { at: number; value: GeocodeHit[] };
const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 100;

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

/** Free-text search with optional location bias + viewport restriction. */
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
  const params = new URLSearchParams({ q, limit: String(options.limit ?? 8) });
  if (options.lat != null && options.lng != null) {
    params.set("lat", String(options.lat));
    params.set("lon", String(options.lng));
    if (options.zoom != null) params.set("zoom", String(options.zoom));
  }
  if (options.bbox) params.set("bbox", options.bbox);
  const key = params.toString();
  const cached = cacheGet(key);
  if (cached) return cached;

  try {
    const response = await fetch(`/api/geocode/photon?${key}`, {
      signal: options.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { items?: GeocodeHit[] };
    const items = (data.items ?? []).filter((item) =>
      Number.isFinite(item?.lat) && Number.isFinite(item?.lng) && typeof item?.label === "string"
    );
    cacheSet(key, items);
    return items;
  } catch {
    return []; // aborted or unavailable — callers render their own empty state
  }
}

/** Reverse geocode a coordinate to a short Persian address label. */
export async function reverseGeocodeFa(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<string | null> {
  const params = new URLSearchParams({
    lat: String(Math.round(lat * 1e6) / 1e6),
    lon: String(Math.round(lng * 1e6) / 1e6),
  });
  const key = params.toString();
  const cached = cacheGet(key);
  if (cached) return cached[0]?.label ?? null;
  try {
    const response = await fetch(`/api/geocode/photon?${key}`, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { items?: GeocodeHit[] };
    const label = data.items?.[0]?.label ?? null;
    cacheSet(key, data.items ?? []);
    return label;
  } catch {
    return null;
  }
}
