/**
 * Runtime map configuration for the browser.
 *
 * The primary provider (OpenFreeMap) needs NO configuration at all — this
 * fetch only tunes the preferred provider (نشان / OpenFreeMap / OSM raster,
 * chosen by the administrator), style overrides and the default viewport. A
 * failed/absent endpoint can never block map rendering.
 */
import {
  MAP_DEFAULT_DARK_STYLE,
  MAP_DEFAULT_LIGHT_STYLE,
  MAP_DEFAULT_RTL_PLUGIN_URL,
  normalizeProviderPreference,
  resolveStyleForTheme,
  type MapProviderPreference,
  type MapTheme,
} from "./map-provider";

export type MapRuntimeConfig = {
  lightStyleUrl: string;
  darkStyleUrl: string;
  neshanMapKey: string;
  rtlPluginUrl: string;
  /** administrator-selected preferred provider; "auto" = documented default order */
  provider: MapProviderPreference;
  /** default viewport (null → engine built-ins) */
  centerLat: number | null;
  centerLng: number | null;
  zoom: number | null;
};

const DEFAULTS: MapRuntimeConfig = {
  lightStyleUrl: MAP_DEFAULT_LIGHT_STYLE,
  darkStyleUrl: MAP_DEFAULT_DARK_STYLE,
  neshanMapKey: "",
  rtlPluginUrl: MAP_DEFAULT_RTL_PLUGIN_URL,
  provider: "auto",
  centerLat: null,
  centerLng: null,
  zoom: null,
};

let cache: { value: MapRuntimeConfig; at: number } | null = null;
const CACHE_TTL_MS = 60_000;

function asTrimmedString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function asFiniteNumberOrNull(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(typeof value === "string" ? value.trim() : NaN);
  return Number.isFinite(n) ? n : null;
}

export async function fetchMapRuntimeConfig(timeoutMs = 3000): Promise<MapRuntimeConfig> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  let value: MapRuntimeConfig = { ...DEFAULTS };
  try {
    const response = await fetch("/api/config/maps", {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) {
      const data = (await response.json()) as Record<string, unknown>;
      value = {
        lightStyleUrl: asTrimmedString(data.lightStyleUrl, DEFAULTS.lightStyleUrl),
        darkStyleUrl: asTrimmedString(data.darkStyleUrl, DEFAULTS.darkStyleUrl),
        neshanMapKey: typeof data.neshanMapKey === "string" ? data.neshanMapKey.trim() : "",
        rtlPluginUrl: asTrimmedString(data.rtlPluginUrl, DEFAULTS.rtlPluginUrl),
        provider: normalizeProviderPreference(data.provider),
        centerLat: asFiniteNumberOrNull(data.centerLat),
        centerLng: asFiniteNumberOrNull(data.centerLng),
        zoom: asFiniteNumberOrNull(data.zoom),
      };
    }
  } catch {
    // config endpoint unavailable → defaults keep the map fully working
  }
  cache = { value, at: Date.now() };
  return value;
}

export function resolveConfiguredStyle(config: MapRuntimeConfig, theme: MapTheme): string {
  return resolveStyleForTheme(theme, config);
}

/** Default viewport from the admin settings, falling back to the engine defaults. */
export function resolveConfiguredCenter(
  config: MapRuntimeConfig,
): [number, number] | null {
  if (config.centerLat == null || config.centerLng == null) return null;
  return [config.centerLat, config.centerLng];
}
