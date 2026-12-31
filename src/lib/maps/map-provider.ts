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

/** Documented OpenFreeMap styles (no API key, public instance). */
export const OPENFREEMAP_STYLE_URLS = {
  positron: "https://tiles.openfreemap.org/styles/positron",
  bright: "https://tiles.openfreemap.org/styles/bright",
  liberty: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const;

export type OpenFreeMapStyleId = keyof typeof OPENFREEMAP_STYLE_URLS;

/** Bright is the full-color street basemap; Positron is intentionally monochrome. */
export const MAP_DEFAULT_LIGHT_STYLE: string = OPENFREEMAP_STYLE_URLS.bright;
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
 * Engine-level choice persisted in system settings (Admin → Settings → Maps).
 * "maplibre" keeps the keyless OpenFreeMap-first order; "neshan" promotes the
 * Neshan SDK engine to the first candidate when a Web key exists. This only
 * reorders the chain — the safety net itself (every candidate tried at most
 * once, OSM raster last) is invariant and can never be disabled.
 */
export type PreferredMapProvider = "maplibre" | "neshan";

const NESHAN_STYLE_URLS = {
  light: "https://static.neshan.org/sdk/maplibre/styles/light.json",
  dark: "https://static.neshan.org/sdk/maplibre/styles/dark.json",
} as const;

/**
 * Ordered candidate chain, reordered by the admin-selected provider:
 * - preferred "neshan" + Web key → Neshan first, then OpenFreeMap, then OSM raster.
 * - otherwise (default) → OpenFreeMap first, Neshan only when a Web key is
 *   configured, OSM raster as the final safety net.
 * The engine tries each candidate at most once — no infinite fallback loops
 * by construction.
 */
export function buildProviderChain(options: {
  theme: MapTheme;
  lightStyleUrl?: string | null;
  darkStyleUrl?: string | null;
  neshanMapKey?: string | null;
  preferredProvider?: PreferredMapProvider | null;
}): MapStyleCandidate[] {
  const openfreemap: MapStyleCandidate = {
    kind: "url",
    provider: "openfreemap",
    styleUrl: resolveStyleForTheme(options.theme, options),
  };
  const neshanKey = (options.neshanMapKey ?? "").trim();
  const neshan: MapStyleCandidate | null = neshanKey
    ? {
        kind: "url",
        provider: "neshan",
        styleUrl: options.theme === "dark" ? NESHAN_STYLE_URLS.dark : NESHAN_STYLE_URLS.light,
      }
    : null;
  const osmRaster: MapStyleCandidate = { kind: "inline", provider: "osm-raster", style: OSM_RASTER_STYLE };

  if (options.preferredProvider === "neshan" && neshan) {
    return [neshan, openfreemap, osmRaster];
  }
  const chain: MapStyleCandidate[] = [openfreemap];
  if (neshan) chain.push(neshan);
  chain.push(osmRaster);
  return chain;
}
