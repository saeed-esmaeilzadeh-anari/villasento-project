/**
 * Runtime map configuration for the browser.
 *
 * The primary provider (OpenFreeMap) needs NO configuration at all — this
 * fetch tunes style overrides, the optional Neshan key and the active engine
 * chosen in Admin → Settings → Maps. A failed/absent endpoint can never block
 * map rendering.
 */
import {
  MAP_DEFAULT_DARK_STYLE,
  MAP_DEFAULT_LIGHT_STYLE,
  MAP_DEFAULT_RTL_PLUGIN_URL,
  resolveStyleForTheme,
  type MapTheme,
  type PreferredMapProvider,
} from "./map-provider";

export type MapRuntimeConfig = {
  lightStyleUrl: string;
  darkStyleUrl: string;
  neshanMapKey: string;
  rtlPluginUrl: string;
  /** engine selected in Admin → Settings → Maps ("neshan" promotes the Neshan SDK to first candidate) */
  activeProvider: PreferredMapProvider;
};

const DEFAULTS: MapRuntimeConfig = {
  lightStyleUrl: MAP_DEFAULT_LIGHT_STYLE,
  darkStyleUrl: MAP_DEFAULT_DARK_STYLE,
  neshanMapKey: "",
  rtlPluginUrl: MAP_DEFAULT_RTL_PLUGIN_URL,
  activeProvider: "maplibre",
};

let cache: { value: MapRuntimeConfig; at: number } | null = null;
const CACHE_TTL_MS = 60_000;

function asTrimmedString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export async function fetchMapRuntimeConfig(timeoutMs = 3000): Promise<MapRuntimeConfig> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  let value = DEFAULTS;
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
        activeProvider: data.activeProvider === "neshan" ? "neshan" : "maplibre",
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
