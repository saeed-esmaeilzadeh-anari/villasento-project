"use client";

/**
 * VilaSento map engine — provider-independent MapLibre GL JS runtime.
 *
 * Replaces the old Neshan-only component:
 * - Primary provider: OpenFreeMap vector styles (keyless, configurable).
 * - Style URLs resolve at request time from /api/config/maps (per-deployment
 *   override possible) — switching providers never rewrites map components.
 * - Every URL candidate is probed at most once, then a safe inline raster
 *   style guarantees the page can never be left without a map.
 * - Persian/Arabic label shaping via the RTL text plugin (URL configurable).
 * - Dynamic client-side import (SSR-safe), explicit cleanup, theme-aware.
 */

import { useEffect, useRef, useState } from "react";
import type { Map as MLMap, StyleSpecification } from "maplibre-gl";
import { resolveMapLibreRuntime } from "@/lib/maps/maplibre-runtime";
import { fetchMapRuntimeConfig } from "@/lib/maps/map-config";
import {
  buildProviderChain,
  OSM_RASTER_STYLE,
  type MapProviderId,
  type MapStyleCandidate,
} from "@/lib/maps/map-provider";
import "maplibre-gl/dist/maplibre-gl.css";

export type MapLibreLib = typeof import("maplibre-gl");
export type MapLibreApi = { map: MLMap; lib: MapLibreLib; provider: MapProviderId };

function currentTheme(): "light" | "dark" {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark")
    ? "dark"
    : "light";
}

/** Small TTL cache so navigations never re-probe a healthy (or broken) style. */
const probeCache = new Map<string, { ok: boolean; at: number }>();
const PROBE_TTL_MS = 60_000;

async function probeStyleUrl(url: string): Promise<boolean> {
  const cached = probeCache.get(url);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.ok;
  let ok = false;
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
      headers: { Accept: "application/json" },
    });
    ok = response.ok;
  } catch {
    ok = false;
  }
  probeCache.set(url, { ok, at: Date.now() });
  return ok;
}

let rtlPluginApplied: string | null = null;

function applyRtlTextPlugin(lib: MapLibreLib, pluginUrl: string): void {
  if (rtlPluginApplied === pluginUrl) return;
  const runtime = lib as unknown as {
    setRTLTextPlugin?: (url: string, callback: (error: Error | null) => void, force?: boolean) => void;
  };
  if (typeof runtime.setRTLTextPlugin !== "function") return;
  try {
    runtime.setRTLTextPlugin(pluginUrl, (error) => {
      if (error) console.warn("[MapLibreMap] RTL text plugin failed to load; labels may lack Persian shaping.", error);
    }, true);
    rtlPluginApplied = pluginUrl;
  } catch {
    // already set in this session — safe to ignore
  }
}

/** Pick the first healthy candidate; the inline raster candidate always wins as last resort. */
async function selectStyleCandidate(
  candidates: MapStyleCandidate[],
): Promise<{ candidate: MapStyleCandidate }> {
  for (const candidate of candidates) {
    if (candidate.kind === "inline") return { candidate };
    if (await probeStyleUrl(candidate.styleUrl)) return { candidate };
  }
  // buildProviderChain always ends with the inline raster candidate
  const fallback = candidates[candidates.length - 1];
  return { candidate: fallback.kind === "inline" ? fallback : { kind: "inline", provider: "osm-raster", style: OSM_RASTER_STYLE } };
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
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [themeTick, setThemeTick] = useState(0); // bumped on light/dark switch → clean re-init
  const onReadyRef = useRef(onReady);
  useEffect(() => { onReadyRef.current = onReady; }, [onReady]);

  // theme switch: re-create the map with the matching style so consumers re-run
  // their ready handler (sources/markers are rebuilt by their own ready logic)
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const lastTheme = currentTheme();
    const observer = new MutationObserver(() => {
      const next = currentTheme();
      if (next !== lastTheme || next !== currentTheme()) {
        setThemeTick((tick) => tick + 1);
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let localMap: MLMap | null = null;

    (async () => {
      const el = ref.current;
      if (!el || mapRef.current) return;
      const centerLatLng = center ?? [36.5214, 59.3925]; // پیش‌فرض: محور جاده سنتو
      const centerArr: [number, number] = [centerLatLng[1], centerLatLng[0]]; // MapLibre = [lng, lat]

      const config = await fetchMapRuntimeConfig();
      if (cancelled || !ref.current) return;

      const chain = buildProviderChain({
        theme: currentTheme(),
        lightStyleUrl: config.lightStyleUrl,
        darkStyleUrl: config.darkStyleUrl,
        neshanMapKey: config.neshanMapKey,
      });
      const { candidate } = await selectStyleCandidate(chain);
      if (cancelled || !ref.current) return;

      const mlModule = await import("maplibre-gl");
      if (cancelled || !ref.current) return;
      const lib = resolveMapLibreRuntime<MapLibreLib>(mlModule);
      applyRtlTextPlugin(lib, config.rtlPluginUrl);

      const style: string | StyleSpecification = candidate.kind === "url"
        ? candidate.styleUrl
        : (candidate.style as unknown as StyleSpecification);

      const map = new lib.Map({
        container: el,
        style,
        center: centerArr,
        zoom,
        ...(minZoom != null ? { minZoom } : {}),
        ...(maxZoom != null ? { maxZoom } : {}),
        interactive,
        scrollZoom,
      });
      localMap = map;
      map.on("error", () => { /* tile/style hiccups must never break the page */ });
      map.on("load", () => {
        if (cancelled) return;
        mapRef.current = map;
        setReady(true);
        onReadyRef.current?.({ map, lib, provider: candidate.provider });
      });
    })();

    return () => {
      cancelled = true;
      try { localMap?.remove(); } catch { /* noop */ }
      mapRef.current = null;
    };
    // re-init intentionally on themeTick — center/zoom changes are handled by parents via the map instance
  }, [themeTick]);

  return (
    <div
      ref={ref}
      className={className}
      style={{ height: "100%", width: "100%", ...containerStyle }}
      dir="ltr"
      aria-label={ariaLabel}
      role="application"
      data-ready={ready}
    />
  );
}
