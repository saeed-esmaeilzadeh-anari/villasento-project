"use client";

/**
 * Provider-independent MapLibre engine (MapLibre GL JS 5 — pinned, never upgraded).
 *
 * Provider chain (each candidate tried AT MOST once — loop-free by construction).
 * The FIRST candidate follows the engine selected in Admin → Settings → Maps:
 * 1. Neshan vector styles (official SDK, `apiKey` constructor option per
 *    platform.neshan.org docs) — first when the admin picked "neshan" and a
 *    Web key exists.
 * 2. OpenFreeMap vector styles — keyless, ZERO configuration; first by default
 *    ("maplibre") and the immediate fallback after Neshan otherwise.
 * 3. OSM raster inline style — final safety net so a broken provider chain can
 *    never leave the page without a usable map.
 *
 * /api/config/maps is OPTIONAL: a bounded fetch (900ms) tunes style overrides,
 * the Neshan key and the settings-driven provider order. Default keyless
 * OpenFreeMap rendering starts even when the endpoint is slow, missing or broken.
 *
 * The library is loaded client-side via dynamic import (SSR-safe), exactly
 * like the legacy NeshanMap engine.
 *
 * Integrated floating controls (zoom/fullscreen/layers/geolocation) render as
 * a DOM overlay when `showControls` is true (default: true for interactive maps).
 */

import { useEffect, useRef, useState } from "react";
import type { Map as MLMap, StyleSpecification } from "maplibre-gl";
import { resolveMapLibreRuntime } from "@/lib/maps/maplibre-runtime";
import {
  buildProviderChain,
  OPENFREEMAP_STYLE_URLS,
  type MapStyleCandidate,
  type MapTheme,
} from "@/lib/maps/map-provider";
import { fetchMapRuntimeConfig } from "@/lib/maps/map-config";
import { setMapBaseStylePreservingOverlays } from "@/lib/maps/map-style";
import { MapControls } from "./MapControls";
import { cn } from "@/lib/utils";
import "maplibre-gl/dist/maplibre-gl.css";

export type MapLibreLib = typeof import("maplibre-gl");
export type MapLibreProvider = "openfreemap" | "neshan" | "osm-raster";
export type MapLibreApi = { map: MLMap; lib: MapLibreLib; provider: MapLibreProvider };

/** maplibre-gl@5.24: setRTLTextPlugin(pluginURL, lazy) → Promise (no callback). */
let rtlPluginRequested = false;
function ensureRtlTextPlugin(maplibregl: MapLibreLib, pluginUrl: string): void {
  if (rtlPluginRequested) return;
  rtlPluginRequested = true;
  try {
    maplibregl.setRTLTextPlugin(pluginUrl, false).catch(() => {
      // Plugin load failure degrades to unshaped Persian glyphs — never breaks the map.
    });
  } catch {
    // A second registration in the same page throws synchronously — already handled.
  }
}

type MapCandidateOptions = {
  container: HTMLElement;
  centerArr: [number, number]; // [lng, lat] — MapLibre order
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  interactive: boolean;
  scrollZoom: boolean;
  rtlPluginUrl: string;
  neshanKey: string;
};

/**
 * Create one map for one style candidate. Resolves null when the style fails
 * before "load" (fast) or hangs (bounded timeout) so the caller can move to
 * the next candidate. A failed attempt's map instance is always removed.
 */
function attemptCandidate(
  candidate: MapStyleCandidate,
  options: MapCandidateOptions,
  timeoutMs = 6000
): Promise<MapLibreApi | null> {
  return new Promise<MapLibreApi | null>((resolve) => {
    let settled = false;
    let map: MLMap | null = null;

    const settle = (result: MapLibreApi | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const fail = () => {
      try { map?.remove(); } catch { /* never fully initialized */ }
      settle(null);
    };

    const timer = setTimeout(fail, timeoutMs);

    (async () => {
      try {
        let lib: MapLibreLib;
        if (candidate.kind === "url" && candidate.provider === "neshan") {
          const key = options.neshanKey.trim();
          if (!key) return fail();
          const sdkModule = await import("@neshan-maps-platform/maplibre-sdk");
          lib = resolveMapLibreRuntime<MapLibreLib>(sdkModule);
          const NeshanMapCtor = (lib as unknown as Record<string, unknown>).Map as
            | (new (init: Record<string, unknown>) => MLMap)
            | undefined;
          if (!NeshanMapCtor) return fail();
          map = new NeshanMapCtor({
            container: options.container,
            apiKey: key,
            style: candidate.styleUrl,
            center: options.centerArr,
            zoom: options.zoom,
            ...(options.minZoom != null ? { minZoom: options.minZoom } : {}),
            ...(options.maxZoom != null ? { maxZoom: options.maxZoom } : {}),
            interactive: options.interactive,
            scrollZoom: options.scrollZoom,
            rtl: { lazy: false },
          });
        } else {
          const maplibreModule = await import("maplibre-gl");
          lib = resolveMapLibreRuntime<MapLibreLib>(maplibreModule);
          ensureRtlTextPlugin(lib, options.rtlPluginUrl);
          map = new lib.Map({
            container: options.container,
            style: candidate.kind === "url"
              ? candidate.styleUrl
              : (candidate.style as unknown as StyleSpecification),
            center: options.centerArr,
            zoom: options.zoom,
            ...(options.minZoom != null ? { minZoom: options.minZoom } : {}),
            ...(options.maxZoom != null ? { maxZoom: options.maxZoom } : {}),
            interactive: options.interactive,
            scrollZoom: options.scrollZoom,
          });
        }

        const created: MLMap = map;
        let loaded = false;
        created.on("load", () => {
          loaded = true;
          settle({ map: created, lib, provider: candidate.provider });
        });
        created.on("error", () => {
          // Style-level failures surface before "load"; after it, tile
          // hiccups must never break the page.
          if (!loaded) fail();
        });
      } catch {
        fail();
      }
    })();
  });
}

export function MapLibreMap({
  center,
  zoom = 12,
  minZoom,
  maxZoom,
  interactive = true,
  scrollZoom = true,
  onReady,
  className,
  containerStyle,
  ariaLabel = "نقشه",
  showControls = true,
  showFullscreen = true,
  showLayers = true,
  showGeolocation = true,
  controlsClassName,
}: {
  center?: [number, number]; // [lat, lng] — same order as the rest of the app
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  interactive?: boolean;
  scrollZoom?: boolean;
  /** called once when the map finished loading (map instance is stable) */
  onReady?: (api: MapLibreApi) => void;
  className?: string;
  containerStyle?: React.CSSProperties;
  ariaLabel?: string;
  /** نمایش کنترل‌های شناور (zoom/fullscreen/layers/geolocation) */
  showControls?: boolean;
  showFullscreen?: boolean;
  showLayers?: boolean;
  showGeolocation?: boolean;
  /** Optional placement override when a map has its own search overlay. */
  controlsClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const outerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [provider, setProvider] = useState<MapLibreProvider | null>(null);
  const [mapInstance, setMapInstance] = useState<MLMap | null>(null);
  // latest callback without re-binding the map (synced in effect, not render)
  const onReadyRef = useRef(onReady);
  useEffect(() => { onReadyRef.current = onReady; }, [onReady]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const el = ref.current;
      if (!el || mapRef.current) return;
      const theme: MapTheme = document.documentElement.classList.contains("dark")
        ? "dark"
        : "light";

      // Optional, bounded configuration — never a render blocker.
      const [config] = await Promise.all([
        fetchMapRuntimeConfig(900),
        import("maplibre-gl"), // prewarm so the first candidate resolves instantly
      ]);
      if (cancelled || !ref.current) return;

      const centerLatLng = center ?? [36.5214, 59.3925]; // پیش‌فرض: محور جاده سنتو
      const chain = buildProviderChain({
        theme,
        lightStyleUrl: config.lightStyleUrl,
        darkStyleUrl: config.darkStyleUrl,
        neshanMapKey: config.neshanMapKey,
        preferredProvider: config.activeProvider,
      });

      let api: MapLibreApi | null = null;
      for (const candidate of chain) {
        if (cancelled) return;
        api = await attemptCandidate(candidate, {
          container: el,
          centerArr: [centerLatLng[1], centerLatLng[0]],
          zoom,
          minZoom,
          maxZoom,
          interactive,
          scrollZoom,
          rtlPluginUrl: config.rtlPluginUrl,
          neshanKey: config.neshanMapKey,
        });
        if (api) break; // each candidate tried at most once — no fallback loops
      }

      if (cancelled) {
        try { api?.map.remove(); } catch { /* noop */ }
        return;
      }
      if (!api) return; // every provider failed — page stays usable, no crash

      mapRef.current = api.map;
      setMapInstance(api.map);
      setProvider(api.provider);
      setReady(true);
      onReadyRef.current?.(api);
    })();

    return () => {
      cancelled = true;
      try { mapRef.current?.remove(); } catch { /* noop */ }
      mapRef.current = null;
    };
    // init exactly once — center/zoom changes are handled by parents via the map instance
  }, []);

  // گزینه‌های لایه: روشن / تاریک — فقط وقتی OpenFreeMap فعال است
  const layerOptions = provider === "openfreemap" ? [
    {
      id: "light",
      label: "روشن",
      apply: () => { try { if (mapRef.current) setMapBaseStylePreservingOverlays(mapRef.current, OPENFREEMAP_STYLE_URLS.positron); } catch { /* noop */ } },
    },
    {
      id: "dark",
      label: "تاریک",
      apply: () => { try { if (mapRef.current) setMapBaseStylePreservingOverlays(mapRef.current, OPENFREEMAP_STYLE_URLS.dark); } catch { /* noop */ } },
    },
  ] : [];

  return (
    <div
      ref={outerRef}
      className={cn("relative overflow-hidden", className)}
      style={{ ...containerStyle }}
      data-map-outer=""
    >
      <div
        ref={ref}
        style={{ height: "100%", width: "100%" }}
        dir="ltr"
        aria-label={ariaLabel}
        role="application"
        data-ready={ready}
        data-provider={provider ?? "loading"}
      />
      {showControls && interactive && ready && (
        <MapControls
          map={mapInstance}
          containerRef={outerRef}
          showFullscreen={showFullscreen}
          showLayers={showLayers}
          showGeolocation={showGeolocation}
          layerOptions={layerOptions}
          className={controlsClassName}
        />
      )}
    </div>
  );
}
