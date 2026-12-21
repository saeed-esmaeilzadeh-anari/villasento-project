/**
 * Provider-independent map catalog for VilaSento.
 *
 * The map stack must never hard-depend on a single tile vendor:
 * - Primary provider: OpenFreeMap (free, keyless, vector, Iran coverage via
 *   OpenMapTiles schema) — https://openfreemap.org/quick_start/
 * - Secondary (optional): Neshan vector styles, only when a Web key exists.
 * - Last resort (development convenience): OSM raster. The public OSM tile
 *   server is NOT a production tile provider; it only exists here so a
 *   broken provider chain can never leave the page without a map.
 *
 * This file is server-safe (no DOM access) so the API route and the client
 * share the exact same defaults.
 */

export type MapProviderId = "openfreemap" | "neshan" | "osm-raster";

/**
 * Administrator-selectable provider preference (SystemSetting "map.provider").
 * "auto" keeps the documented default order (OpenFreeMap → Neshan → OSM raster);
 * any explicit value moves that provider to the FRONT of the chain while every
 * other provider stays available as an automatic fallback — the map must never
 * die just because the preferred vendor has an outage.
 */
export const MAP_PROVIDER_PREFERENCES = ["auto", "openfreemap", "neshan", "osm-raster"] as const;
export type MapProviderPreference = (typeof MAP_PROVIDER_PREFERENCES)[number];

export function normalizeProviderPreference(value: unknown): MapProviderPreference {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (MAP_PROVIDER_PREFERENCES as readonly string[]).includes(v)
    ? (v as MapProviderPreference)
    : "auto";
}

/** Documented OpenFreeMap styles (no API key, public instance). */
export const OPENFREEMAP_STYLE_URLS = {
  positron: "https://tiles.openfreemap.org/styles/positron",
  bright: "https://tiles.openfreemap.org/styles/bright",
  liberty: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const;

export type OpenFreeMapStyleId = keyof typeof OPENFREEMAP_STYLE_URLS;

export const MAP_DEFAULT_LIGHT_STYLE: string = OPENFREEMAP_STYLE_URLS.positron;
export const MAP_DEFAULT_DARK_STYLE: string = OPENFREEMAP_STYLE_URLS.dark;

/**
 * RTL text shaping plugin (Persian/Arabic labels). MapLibre 5.x pairs with
 * rtl-text 0.3.0 (maplibre-gl@5.24 setRTLTextPlugin(url, lazy)). jsdelivr is
 * used because it is reachable from Iranian networks, and the URL stays
 * overridable per deployment via MAP_RTL_PLUGIN_URL.
 */
export const MAP_DEFAULT_RTL_PLUGIN_URL =
  "https://cdn.jsdelivr.net/npm/@mapbox/mapbox-gl-rtl-text@0.3.0/dist/mapbox-gl-rtl-text.js";

export const MAP_ATTRIBUTION = "OpenFreeMap © OpenMapTiles data from OpenStreetMap contributors";

export type MapTheme = "light" | "dark";

/** Light/dark style resolution with per-deployment overrides. */
export function resolveStyleForTheme(
  theme: MapTheme,
  overrides?: { lightStyleUrl?: string | null; darkStyleUrl?: string | null } | null
): string {
  const url = theme === "dark"
    ? (overrides?.darkStyleUrl || MAP_DEFAULT_DARK_STYLE)
    : (overrides?.lightStyleUrl || MAP_DEFAULT_LIGHT_STYLE);
  return url.trim() || (theme === "dark" ? MAP_DEFAULT_DARK_STYLE : MAP_DEFAULT_LIGHT_STYLE);
}

/** OpenStreetMap raster — development fallback only, never the primary provider. */
export const OSM_RASTER_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
} as const;

export type MapStyleCandidate =
  | { kind: "url"; provider: Exclude<MapProviderId, "osm-raster">; styleUrl: string }
  | { kind: "inline"; provider: "osm-raster"; style: typeof OSM_RASTER_STYLE };

/**
 * Ordered candidate chain. Default order: OpenFreeMap first, Neshan only when
 * a Web key is configured, OSM raster as the final safety net. When a
 * `preferredProvider` is given (admin setting "map.provider") that provider is
 * moved to the front — when it is "neshan" without a configured Web key the
 * Neshan candidate is simply absent, so the chain never contains a candidate
 * that cannot authenticate. The engine tries each candidate at most once — no
 * infinite fallback loops by construction.
 */
export function buildProviderChain(options: {
  theme: MapTheme;
  lightStyleUrl?: string | null;
  darkStyleUrl?: string | null;
  neshanMapKey?: string | null;
  preferredProvider?: MapProviderPreference;
}): MapStyleCandidate[] {
  const chain: MapStyleCandidate[] = [
    { kind: "url", provider: "openfreemap", styleUrl: resolveStyleForTheme(options.theme, options) },
  ];
  const neshanKey = (options.neshanMapKey ?? "").trim();
  if (neshanKey) {
    chain.push({
      kind: "url",
      provider: "neshan",
      styleUrl: options.theme === "dark"
        ? "https://static.neshan.org/sdk/maplibre/styles/dark.json"
        : "https://static.neshan.org/sdk/maplibre/styles/light.json",
    });
  }
  chain.push({ kind: "inline", provider: "osm-raster", style: OSM_RASTER_STYLE });

  const preferred = normalizeProviderPreference(options.preferredProvider);
  if (preferred !== "auto") {
    const index = chain.findIndex((candidate) => candidate.provider === preferred);
    if (index > 0) chain.unshift(...chain.splice(index, 1));
  }
  return chain;
}
