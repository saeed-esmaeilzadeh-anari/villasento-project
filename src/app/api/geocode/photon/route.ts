import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Server-side proxy for the OPTIONAL Photon geocoder (public instance
 * photon.komoot.io, or a self-hosted instance via PHOTON_BASE_URL).
 *
 * The curated Region database (/api/regions) is the PRIMARY address source;
 * this endpoint is only the free-text Persian search and reverse-geocoding
 * secondary layer. Design rules:
 * - PHOTON_BASE_URL set to an empty string disables the proxy entirely (503).
 * - Every failure mode degrades to an empty `items` list — maps and forms
 *   never depend on geocoding being available.
 * - No credentials exist or are forwarded; nothing reaches the client bundle.
 * - Query contract matches src/lib/maps/geocoding.ts (GeocodeHit):
 *   forward:  ?q=<text>&lat=&lon=&zoom=&bbox=minLng,minLat,maxLng,maxLat&limit=
 *   reverse:  ?lat=&lon=&limit=
 */

const DEFAULT_UPSTREAM = "https://photon.komoot.io";
const UPSTREAM_TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 200;
const MAX_LIMIT = 20;
const MAX_QUERY_LENGTH = 120;

type GeocodeItem = { label: string; lat: number; lng: number };

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
} as const;

const cache = new Map<string, { at: number; value: GeocodeItem[] }>();

function cacheGet(key: string): GeocodeItem[] | null {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.at < CACHE_TTL_MS) return entry.value;
  if (entry) cache.delete(key);
  return null;
}

function cacheSet(key: string, value: GeocodeItem[]): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
}

/** "" disables the proxy on purpose; anything else becomes the upstream base. */
function upstreamBase(env: Record<string, string | undefined>): string | null {
  const raw = (env.PHOTON_BASE_URL ?? DEFAULT_UPSTREAM).trim().replace(/\/+$/, "");
  return raw || null;
}

function parseBoundedNumber(value: string | null, min: number, max: number): number | null {
  if (value == null || !value.trim()) return null;
  const parsed = Number(value.trim());
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

function parseLimit(value: string | null, fallback: number): number {
  const parsed = Number(value?.trim());
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.round(parsed), MAX_LIMIT);
}

/** "minLng,minLat,maxLng,maxLat" (client order) — validated, normalized, clamped. */
function parseBbox(value: string | null): string | null {
  if (!value) return null;
  const parts = value.split(",").map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [lngA, latA, lngB, latB] = parts;
  const west = Math.max(-180, Math.min(lngA, lngB));
  const east = Math.min(180, Math.max(lngA, lngB));
  const south = Math.max(-90, Math.min(latA, latB));
  const north = Math.min(90, Math.max(latA, latB));
  if (east - west < 0.001 || north - south < 0.001) return null;
  return `${west.toFixed(6)},${south.toFixed(6)},${east.toFixed(6)},${north.toFixed(6)}`;
}

const LABEL_FIELDS = ["name", "district", "city", "county", "state", "country"] as const;

/** Photon GeoJSON → flat { label, lat, lng } items (coordinates are [lon, lat]). */
function normalizePhotonResponse(payload: unknown): GeocodeItem[] {
  const features = (payload as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const items: GeocodeItem[] = [];
  for (const feature of features) {
    const coordinates = (feature as { geometry?: { coordinates?: unknown } })?.geometry?.coordinates;
    const lng = Array.isArray(coordinates) ? Number(coordinates[0]) : NaN;
    const lat = Array.isArray(coordinates) ? Number(coordinates[1]) : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const props = (feature as { properties?: Record<string, unknown> })?.properties ?? {};
    items.push({ label: buildLabel(props, lat, lng), lat, lng });
  }
  return items;
}

function buildLabel(props: Record<string, unknown>, lat: number, lng: number): string {
  const parts: string[] = [];
  const street = typeof props.street === "string" ? props.street.trim() : "";
  const housenumber = typeof props.housenumber === "string" ? props.housenumber.trim() : "";
  if (street && housenumber) parts.push(`${street} ${housenumber}`);
  for (const field of LABEL_FIELDS) {
    const value = props[field];
    if (typeof value === "string" && value.trim() && !parts.includes(value.trim())) {
      parts.push(value.trim());
    }
  }
  // Deterministic, never-invented fallback: the queried coordinate itself.
  return parts.join("، ") || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export async function GET(request: Request) {
  const base = upstreamBase(process.env);
  if (!base) {
    // Operator disabled the optional geocoder — degrade, never fail the UI.
    return NextResponse.json({ items: [] }, { status: 503, headers: NO_STORE_HEADERS });
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);
  const lat = parseBoundedNumber(url.searchParams.get("lat"), -90, 90);
  const lon = parseBoundedNumber(url.searchParams.get("lon"), -180, 180);
  const zoom = parseBoundedNumber(url.searchParams.get("zoom"), 0, 20);
  const bbox = parseBbox(url.searchParams.get("bbox"));
  const limit = parseLimit(url.searchParams.get("limit"), q ? 8 : 5);

  const cacheKey = [q, lat ?? "", lon ?? "", zoom ?? "", bbox ?? "", limit].join("|");
  const cached = cacheGet(cacheKey);
  if (cached) {
    return NextResponse.json({ items: cached }, { headers: NO_STORE_HEADERS });
  }

  const upstream = new URL(`${base}${q ? "/api" : "/reverse"}`);
  upstream.searchParams.set("limit", String(limit));
  if (q) {
    upstream.searchParams.set("q", q);
    // Location priority (documented Photon parameters) when the client can bias.
    if (lat != null && lon != null) {
      upstream.searchParams.set("lat", String(lat));
      upstream.searchParams.set("lon", String(lon));
      if (zoom != null) upstream.searchParams.set("zoom", String(zoom));
    }
  } else {
    if (lat == null || lon == null) {
      return NextResponse.json({ items: [] }, { status: 400, headers: NO_STORE_HEADERS });
    }
    upstream.searchParams.set("lat", String(lat));
    upstream.searchParams.set("lon", String(lon));
  }
  if (bbox) upstream.searchParams.set("bbox", bbox);
  // Photon's `lang` whitelist has no Persian entry; leaving it unset returns
  // OSM primary (local) names, which is what Persian users expect.

  try {
    const response = await fetch(upstream, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) {
      return NextResponse.json({ items: [] }, { status: 502, headers: NO_STORE_HEADERS });
    }
    const payload: unknown = await response.json();
    const items = normalizePhotonResponse(payload);
    cacheSet(cacheKey, items);
    return NextResponse.json({ items }, { headers: NO_STORE_HEADERS });
  } catch {
    // Timeout, DNS failure, upstream 5xx — the optional layer degrades to [].
    return NextResponse.json({ items: [] }, { status: 502, headers: NO_STORE_HEADERS });
  }
}
