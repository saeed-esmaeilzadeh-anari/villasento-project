import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-side geocoding proxy (Photon protocol).
 *
 * - The browser never talks to a third-party geocoder directly: no CORS
 *   surface, no credentials in bundles, and the endpoint can be pointed at a
 *   self-hosted, Iran-focused Photon instance later via PHOTON_BASE_URL.
 * - PHOTON_BASE_URL="" disables geocoding entirely (clear 503 contract).
 * - Region-DB search (/api/regions) stays the PRIMARY address source; this
 *   proxy is the optional secondary for full-text/Persian address lookup and
 *   reverse geocoding.
 */

const DEFAULT_PHOTON_BASE_URL = "https://photon.komoot.io";
const UPSTREAM_TIMEOUT_MS = 6000;
const MAX_LIMIT = 20;

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string | number | undefined>;
};

function buildLabel(properties: Record<string, string | number | undefined>): string {
  const parts = [
    properties.name,
    properties.street && properties.name !== properties.street ? properties.street : undefined,
    properties.district,
    properties.city,
    properties.state,
  ].filter((part): part is string => typeof part === "string" && part.trim().length > 0);
  // dedupe while keeping order (district/city/state often repeat)
  const seen = new Set<string>();
  return parts.filter((p) => (seen.has(p) ? false : (seen.add(p), true))).join("، ");
}

function num(value: string | null): number | null {
  if (value == null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET(request: Request) {
  const configured = process.env.PHOTON_BASE_URL;
  const baseUrl = configured === "" ? "" : (configured?.trim() || DEFAULT_PHOTON_BASE_URL);
  if (!baseUrl) {
    return NextResponse.json(
      { error: "geocoding_disabled", items: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const sp = new URL(request.url).searchParams;
  const query = (sp.get("q") ?? "").trim().slice(0, 120);
  const lat = num(sp.get("lat"));
  const lon = num(sp.get("lon"));
  const limit = Math.min(Math.max(num(sp.get("limit")) ?? 8, 1), MAX_LIMIT);

  let upstream: URL;
  if (query) {
    upstream = new URL(`${baseUrl.replace(/\/$/, "")}/api`);
    upstream.searchParams.set("q", query);
    upstream.searchParams.set("limit", String(limit));
    upstream.searchParams.set("lang", "default"); // local (Persian) names first
    // location bias: prefer the map viewport center when provided
    if (lat != null && lon != null) {
      upstream.searchParams.set("lat", String(lat));
      upstream.searchParams.set("lon", String(lon));
      const zoom = num(sp.get("zoom"));
      if (zoom != null) upstream.searchParams.set("zoom", String(Math.min(Math.max(zoom, 1), 19)));
    }
    const bbox = (sp.get("bbox") ?? "").trim();
    if (bbox && /^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(bbox)) {
      upstream.searchParams.set("bbox", bbox);
    }
  } else if (lat != null && lon != null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
    upstream = new URL(`${baseUrl.replace(/\/$/, "")}/reverse`);
    upstream.searchParams.set("lat", String(lat));
    upstream.searchParams.set("lon", String(lon));
    upstream.searchParams.set("lang", "default");
  } else {
    return NextResponse.json(
      { error: "invalid_request", items: [] },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const response = await fetch(upstream, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: { Accept: "application/json", "User-Agent": "VilaSento/1.0 (geocoding proxy)" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`upstream ${response.status}`);
    const data = (await response.json()) as { features?: PhotonFeature[] };
    const items = (data.features ?? [])
      .map((feature) => {
        const [lng, fLat] = feature.geometry?.coordinates ?? [];
        if (!Number.isFinite(lng) || !Number.isFinite(fLat)) return null;
        return {
          label: buildLabel(feature.properties ?? {}) || "موقعیت بدون نشانی",
          lat: Math.round((fLat as number) * 1e6) / 1e6,
          lng: Math.round((lng as number) * 1e6) / 1e6,
          kind: String(feature.properties?.osm_value ?? feature.properties?.osm_key ?? "place"),
        };
      })
      .filter((item): item is { label: string; lat: number; lng: number; kind: string } => item !== null)
      .slice(0, limit);

    return NextResponse.json(
      { items },
      { headers: { "Cache-Control": "private, max-age=60" } },
    );
  } catch {
    // graceful degradation: the map itself never depends on geocoding
    return NextResponse.json(
      { error: "geocoding_unavailable", items: [] },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
