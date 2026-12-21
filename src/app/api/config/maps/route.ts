import { NextResponse } from "next/server";
import { getNeshanMapKey } from "@/lib/maps/neshan-config";
import {
  MAP_DEFAULT_DARK_STYLE,
  MAP_DEFAULT_LIGHT_STYLE,
  MAP_DEFAULT_RTL_PLUGIN_URL,
  normalizeProviderPreference,
  type MapProviderPreference,
} from "@/lib/maps/map-provider";
import { getAllSettings } from "@/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Runtime map tuning endpoint — OPTIONAL by design.
 *
 * The map renders with ZERO configuration: OpenFreeMap needs no key and the
 * client falls back to the same defaults shown here when this endpoint is
 * unavailable or slow. This route only tunes the deployment:
 * - map.provider SystemSetting → preferred tile vendor (نشان / OpenFreeMap /
 *   OSM raster), chosen by the administrator in Settings → نقشه.
 * - map.neshanKey SystemSetting → Neshan Web key with the NESHAN_MAP_WEB_KEY /
 *   NEXT_PUBLIC_NESHAN_MAP_KEY env vars as legacy fallback (public Web key by
 *   design — read at request time instead of embedding NEXT_PUBLIC_* into the
 *   build-time client bundle). The map never requires it.
 * - map.lightStyleUrl / map.darkStyleUrl / map.rtlPluginUrl SystemSettings →
 *   style/plugin overrides (MAP_STYLE_LIGHT_URL / MAP_STYLE_DARK_URL /
 *   MAP_RTL_PLUGIN_URL env vars remain supported as deployment defaults).
 * - map.centerLat / map.centerLng / map.zoom → default viewport for maps that
 *   have no anchor of their own.
 *
 * Precedence: administrator SystemSetting first (non-empty wins), env var
 * second, engine default last. A database hiccup degrades to env/defaults so
 * the endpoint can never break map rendering.
 */
function firstNonEmpty(...values: (string | undefined | null)[]): string {
  for (const v of values) {
    const t = (v ?? "").trim();
    if (t) return t;
  }
  return "";
}

export async function GET() {
  const env = process.env;

  let settings: Record<string, string> = {};
  try {
    settings = await getAllSettings();
  } catch {
    // DB unavailable → env vars and engine defaults keep the map fully working
  }

  const provider: MapProviderPreference = normalizeProviderPreference(settings["map.provider"]);
  const lightStyleUrl = firstNonEmpty(settings["map.lightStyleUrl"], env.MAP_STYLE_LIGHT_URL, MAP_DEFAULT_LIGHT_STYLE);
  const darkStyleUrl = firstNonEmpty(settings["map.darkStyleUrl"], env.MAP_STYLE_DARK_URL, MAP_DEFAULT_DARK_STYLE);
  const rtlPluginUrl = firstNonEmpty(settings["map.rtlPluginUrl"], env.MAP_RTL_PLUGIN_URL, MAP_DEFAULT_RTL_PLUGIN_URL);
  const neshanMapKey = firstNonEmpty(settings["map.neshanKey"], getNeshanMapKey(env));

  const centerLat = Number((settings["map.centerLat"] ?? "").trim());
  const centerLng = Number((settings["map.centerLng"] ?? "").trim());
  const zoom = Number((settings["map.zoom"] ?? "").trim());

  return NextResponse.json(
    {
      provider,
      lightStyleUrl,
      darkStyleUrl,
      rtlPluginUrl,
      neshanMapKey,
      centerLat: Number.isFinite(centerLat) ? centerLat : null,
      centerLng: Number.isFinite(centerLng) ? centerLng : null,
      zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : null,
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
      },
    }
  );
}
