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
 * Runtime map tuning endpoint — OPTIONAL by design.
 *
 * The map renders with ZERO configuration: OpenFreeMap needs no key and the
 * client falls back to the same defaults shown here when this endpoint is
 * unavailable or slow. This route only tunes the deployment:
 * - MAP_STYLE_LIGHT_URL / MAP_STYLE_DARK_URL: style overrides
 * - MAP_RTL_PLUGIN_URL: self-hosted RTL shaping plugin
 * - neshanMapKey: legacy OPTIONAL passthrough (public Web key by design, as
 *   before — read at request time instead of embedding NEXT_PUBLIC_* into the
 *   build-time client bundle). The map never requires it.
 */
export async function GET() {
  const env = process.env;
  const lightStyleUrl = (env.MAP_STYLE_LIGHT_URL ?? "").trim() || MAP_DEFAULT_LIGHT_STYLE;
  const darkStyleUrl = (env.MAP_STYLE_DARK_URL ?? "").trim() || MAP_DEFAULT_DARK_STYLE;
  const rtlPluginUrl = (env.MAP_RTL_PLUGIN_URL ?? "").trim() || MAP_DEFAULT_RTL_PLUGIN_URL;

  return NextResponse.json(
    {
      lightStyleUrl,
      darkStyleUrl,
      rtlPluginUrl,
      neshanMapKey: getNeshanMapKey(env),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
      },
    }
  );
}
