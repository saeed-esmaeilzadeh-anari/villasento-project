"use client";

/**
 * نقشه نشان بر پایه MapLibre GL JS (کیت رسمی توسعه‌دهندگان نشان).
 *
 * - کلید دسترسی فقط از متغیر محیطی `NEXT_PUBLIC_NESHAN_MAP_KEY` خوانده می‌شود
 *   (کلید رایگان «نقشه وب» از platform.neshan.org — هرگز در کد هاردکد نیست).
 * - بدون کلید: به‌جای خطا، یک استایل رستری OpenStreetMap بدون کلید لود می‌شود
 *   تا نقشه در هیچ محیطی نشکند؛ به‌محض تنظیم کلید، کاشی‌های برداری نشان فعال
 *   می‌شوند (حالت‌های light/dark مطابق تم سایت).
 * - کتابخانه فقط سمت کلاینت به‌صورت dynamic import لود می‌شود (SSR-safe).
 */

import { useEffect, useRef, useState } from "react";
import type { Map as MLMap, StyleSpecification } from "maplibre-gl";
import { resolveMapLibreRuntime } from "@/lib/maps/maplibre-runtime";
import "@neshan-maps-platform/maplibre-sdk/style.css";
import "maplibre-gl/dist/maplibre-gl.css";

export type NeshanLib = typeof import("maplibre-gl");
export type NeshanApi = { map: MLMap; lib: NeshanLib; provider: "neshan" | "osm" };

/** استایل‌های برداری میزبانی‌شده نشان (طبق مستندات رسمی platform.neshan.org) */
const NESHAN_LIGHT_STYLE = "https://static.neshan.org/sdk/maplibre/styles/light.json";
const NESHAN_DARK_STYLE = "https://static.neshan.org/sdk/maplibre/styles/dark.json";

/** استایل رستری OSM بدون کلید — fallback امن برای محیط‌های بدون NESHAN_MAP_KEY */
const OSM_RASTER_STYLE: StyleSpecification = {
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
};

export function NeshanMap({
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
  onReady?: (api: NeshanApi) => void;
  className?: string;
  containerStyle?: React.CSSProperties;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  // latest callback without re-binding the map (synced in effect, not render)
  const onReadyRef = useRef(onReady);
  useEffect(() => { onReadyRef.current = onReady; }, [onReady]);

  useEffect(() => {
    let cancelled = false;
    let localMap: MLMap | null = null;

    (async () => {
      const el = ref.current;
      if (!el || mapRef.current) return;
      const centerLatLng = center ?? [36.5214, 59.3925]; // پیش‌فرض: محور جاده سنتو
      const centerArr: [number, number] = [centerLatLng[1], centerLatLng[0]]; // MapLibre = [lng, lat]

      // Resolve the public Web key at request time so changing the hosting
      // environment does not require rebuilding the Next.js client bundle.
      let key = "";
      try {
        const response = await fetch("/api/config/maps", { cache: "no-store" });
        if (response.ok) {
          const config = await response.json() as { neshanMapKey?: unknown };
          key = typeof config.neshanMapKey === "string" ? config.neshanMapKey.trim() : "";
        }
      } catch (error) {
        console.warn("[NeshanMap] Runtime map configuration is unavailable; using OpenStreetMap.", error);
      }
      let map: MLMap;
      let lib: NeshanLib;
      let provider: "neshan" | "osm";

      if (key) {
        try {
          const sdkModule = await import("@neshan-maps-platform/maplibre-sdk");
          if (cancelled || !ref.current) return;
          const isDark = document.documentElement.classList.contains("dark");
          // The SDK exposes its complete MapLibre namespace as the default
          // export. The module namespace may expose Map as a named export,
          // but Marker/Popup are not guaranteed to exist on that namespace.
          const sdkRuntime = resolveMapLibreRuntime<NeshanLib>(sdkModule);
          map = new sdkModule.Map({
            container: el,
            apiKey: key,
            style: isDark ? NESHAN_DARK_STYLE : NESHAN_LIGHT_STYLE,
            center: centerArr,
            zoom,
            ...(minZoom != null ? { minZoom } : {}),
            ...(maxZoom != null ? { maxZoom } : {}),
            interactive,
            scrollZoom,
            rtl: { lazy: false },
          }) as unknown as MLMap;
          // Keep Map, Marker and Popup from the exact SDK runtime that created
          // the map; mixing constructors from another MapLibre copy is unsafe.
          lib = sdkRuntime;
          provider = "neshan";
        } catch (error) {
          if (cancelled || !ref.current) return;
          console.error("[NeshanMap] Neshan SDK initialization failed; falling back to OpenStreetMap.", error);
          const ml = await import("maplibre-gl");
          if (cancelled || !ref.current) return;
          map = new ml.default.Map({
            container: el,
            style: OSM_RASTER_STYLE,
            center: centerArr,
            zoom,
            ...(minZoom != null ? { minZoom } : {}),
            ...(maxZoom != null ? { maxZoom } : {}),
            interactive,
            scrollZoom,
          });
          lib = ml.default as unknown as NeshanLib;
          provider = "osm";
        }
      } else {
        const ml = await import("maplibre-gl");
        if (cancelled || !ref.current) return;
        map = new ml.default.Map({
          container: el,
          style: OSM_RASTER_STYLE,
          center: centerArr,
          zoom,
          ...(minZoom != null ? { minZoom } : {}),
          ...(maxZoom != null ? { maxZoom } : {}),
          interactive,
          scrollZoom,
        });
        lib = ml.default as unknown as NeshanLib;
        provider = "osm";
      }

      localMap = map;
      map.on("error", () => { /* tile/style hiccups must never break the page */ });
      map.on("load", () => {
        if (cancelled) return;
        mapRef.current = map;
        setReady(true);
        onReadyRef.current?.({ map, lib, provider });
      });
    })();

    return () => {
      cancelled = true;
      try { localMap?.remove(); } catch { /* noop */ }
      mapRef.current = null;
    };
    // init exactly once — center/zoom changes are handled by parents via the map instance
  }, []);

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
