import { NextResponse } from "next/server";
import { getNeshanMapKey } from "@/lib/maps/neshan-config";
import { getStoredSetting } from "@/server/settings";
import {
  MAP_DEFAULT_DARK_STYLE,
  MAP_DEFAULT_LIGHT_STYLE,
  MAP_DEFAULT_RTL_PLUGIN_URL,
  type PreferredMapProvider,
} from "@/lib/maps/map-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Runtime map tuning endpoint — OPTIONAL by design.
 *
 * The map renders with ZERO configuration: OpenFreeMap needs no key and the
 * client falls back to the same defaults shown here when this endpoint is
 * unavailable or slow. This route tunes the deployment:
 * - activeProvider: the engine selected in Admin → Settings → Maps
 *   ("maplibre" = OpenFreeMap-first, keyless default; "neshan" = Neshan SDK
 *   first). Env MAP_ACTIVE_PROVIDER acts as a deployment-level default until
 *   an administrator saves an explicit choice. The stored selection always
 *   wins over the env default.
 * - map.neshanKey setting (Admin → Settings) wins over the NESHAN_MAP_WEB_KEY /
 *   NEXT_PUBLIC_NESHAN_MAP_KEY env fallback.
 * - MAP_STYLE_LIGHT_URL / MAP_STYLE_DARK_URL: style overrides
 * - MAP_RTL_PLUGIN_URL: self-hosted RTL shaping plugin
 * - neshanMapKey: legacy OPTIONAL passthrough (public Web key by design, as
 *   before — read at request time instead of embedding NEXT_PUBLIC_* into the
 *   build-time client bundle). The map never requires it.
 */

const ACTIVE_PROVIDERS: readonly PreferredMapProvider[] = ["maplibre", "neshan"];

function resolveActiveProvider(stored: string | null, env: NodeJS.ProcessEnv): PreferredMapProvider {
  const saved = (stored ?? "").trim().toLowerCase();
  if ((ACTIVE_PROVIDERS as readonly string[]).includes(saved)) return saved as PreferredMapProvider;
  const envValue = (env.MAP_ACTIVE_PROVIDER ?? "").trim().toLowerCase();
  return envValue === "neshan" ? "neshan" : "maplibre";
}

export async function GET() {
  const env = process.env;
  const lightStyleUrl = (env.MAP_STYLE_LIGHT_URL ?? "").trim() || MAP_DEFAULT_LIGHT_STYLE;
  const darkStyleUrl = (env.MAP_STYLE_DARK_URL ?? "").trim() || MAP_DEFAULT_DARK_STYLE;
  const rtlPluginUrl = (env.MAP_RTL_PLUGIN_URL ?? "").trim() || MAP_DEFAULT_RTL_PLUGIN_URL;

  // Settings-driven provider choice. DB hiccups must never take the map
  // endpoint down: fall back to env / defaults so rendering keeps working.
  let storedProvider: string | null = null;
  let storedNeshanKey: string | null = null;
  try {
    [storedProvider, storedNeshanKey] = await Promise.all([
      getStoredSetting("map.activeProvider"),
      getStoredSetting("map.neshanKey"),
    ]);
  } catch {
    // DB unavailable → env/defaults keep the map fully working
  }

  return NextResponse.json(
    {
      lightStyleUrl,
      darkStyleUrl,
      rtlPluginUrl,
      activeProvider: resolveActiveProvider(storedProvider, env),
      neshanMapKey: (storedNeshanKey ?? "").trim() || getNeshanMapKey(env),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
      },
    }
  );
}
