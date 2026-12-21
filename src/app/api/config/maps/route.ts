import { NextResponse } from "next/server";
import { getNeshanMapKey } from "@/lib/maps/neshan-config";
import {
  MAP_DEFAULT_DARK_STYLE,
  MAP_DEFAULT_LIGHT_STYLE,
  MAP_DEFAULT_RTL_PLUGIN_URL,
} from "@/lib/maps/map-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Runtime map configuration. The map works with ZERO configuration — the
 * primary provider (OpenFreeMap) needs no keys. Values here only allow
 * per-deployment style overrides and a self-hosted vector style:
 * - MAP_STYLE_LIGHT_URL / MAP_STYLE_DARK_URL: any vector style URL.
 * - MAP_RTL_PLUGIN_URL: RTL shaping plugin override.
 * - neshanMapKey: legacy/optional passthrough; the map NEVER requires it.
 */
export async function GET() {
  const env = process.env;
  const lightStyleUrl = (env.MAP_STYLE_LIGHT_URL ?? "").trim() || MAP_DEFAULT_LIGHT_STYLE;
  const darkStyleUrl = (env.MAP_STYLE_DARK_URL ?? "").trim() || MAP_DEFAULT_DARK_STYLE;
  const rtlPluginUrl = (env.MAP_RTL_PLUGIN_URL ?? "").trim() || MAP_DEFAULT_RTL_PLUGIN_URL;
  const neshanMapKey = getNeshanMapKey(env);

  return NextResponse.json(
    { provider: "openfreemap", lightStyleUrl, darkStyleUrl, rtlPluginUrl, neshanMapKey },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
      },
    }
  );
}
