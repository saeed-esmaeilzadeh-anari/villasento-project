"use client";

/**
 * کنترل‌های شناور یکپارچه نقشه ویلاسنتو — Zoom، Fullscreen، تغییر لایه و موقعیت من.
 *
 * یک نوار ابزار عمودی شناور در سمت راست (دسکتاپ) یا چپ (موبایل) نقشه که به
 * هر نمونه MapLibreMap اضافه می‌شود. بدون نصب کنترل داخلی MapLibre — کاملاً
 * DOM-based برای کنترل کامل استایل.
 *
 * - دکمه‌های سفید با گوشه‌های گرد و سایه ظریف (مطابق تصویر مرجع)
 * - RTL: ترتیب دکمه‌ها از بالا به پایین، عملکرد از راست
 * - Fullscreen با requestFullscreen روی خود container نقشه
 * - تغییر لایه بین light/dark styles (از provider chain)
 * - موقعیت من با navigator.geolocation و پیام فارسی در صورت خطا
 * - Tooltip فارسی در دسکتاپ، aria-label در همه حالات
 */

import { useState, useCallback, useEffect } from "react";
import type { Map as MLMap } from "maplibre-gl";
import {
  Plus, Minus, Maximize2, Minimize2, LocateFixed, Loader2, Satellite, Map as MapIcon,
} from "lucide-react";
import { setSatellite as applySatellite } from "@/lib/maps/satellite";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export type MapControlsProps = {
  /** نمونه نقشه MapLibre — از onReady در MapLibreMap */
  map: MLMap | null;
  /** container اصلی نقشه برای Fullscreen */
  containerRef?: React.RefObject<HTMLElement | null>;
  /** فعال/غیرفعال کردن Fullscreen */
  showFullscreen?: boolean;
  /** فعال/غیرفعال کردن تغییر لایه */
  showLayers?: boolean;
  /** فعال/غیرفعال کردن موقعیت من */
  showGeolocation?: boolean;
  /** استایل‌های موجود برای تغییر لایه */
  /** جهت کنترل‌ها: راست (پیش‌فرض دسکتاپ) */
  className?: string;
};

export function MapControls({
  map,
  containerRef,
  showFullscreen = true,
  showLayers = true,
  showGeolocation = true,
  className,
}: MapControlsProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [satellite, setSatellite] = useState(false);
  const [satelliteLoading, setSatelliteLoading] = useState(false);
  const [locating, setLocating] = useState(false);

  // sync fullscreen state on ESC / browser fullscreen change
  useEffect(() => {
    const handler = () => {
      const container = containerRef?.current?.closest<HTMLElement>("[data-map-root]") ?? containerRef?.current;
      if (container) setIsFullscreen(document.fullscreenElement === container);
    };
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, [containerRef]);

  const toggleSatellite = useCallback(async () => {
    if (!map || satelliteLoading) return;
    const next = !satellite;
    setSatelliteLoading(true);
    try {
      await applySatellite(map, next);
      setSatellite(next);
    } catch {
      // Keep the selected control state unchanged when a layer cannot load.
      toast.error("نمای ماهواره‌ای بارگذاری نشد");
    } finally {
      setSatelliteLoading(false);
    }
  }, [map, satellite, satelliteLoading]);

  const zoomIn = useCallback(() => {
    map?.zoomIn({ duration: 300 });
  }, [map]);

  const zoomOut = useCallback(() => {
    map?.zoomOut({ duration: 300 });
  }, [map]);

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef?.current?.closest<HTMLElement>("[data-map-root]") ?? containerRef?.current;
    if (!container) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else {
        await container.requestFullscreen();
        setIsFullscreen(true);
        // Resize after the fullscreen layout has settled.
        if (map) requestAnimationFrame(() => map.resize());
      }
    } catch {
      toast.error("حالت تمام‌صفحه در این مرورگر پشتیبانی نمی‌شود");
    }
  }, [containerRef, map]);

  const locateMe = useCallback(() => {
    if (!map) return;
    if (!navigator.geolocation) {
      toast.error("موقعیت‌یابی در این مرورگر پشتیبانی نمی‌شود");
      return;
    }
    setLocating(true);
    const mapRef = map;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { longitude, latitude } = pos.coords;
        mapRef.flyTo({ center: [longitude, latitude], zoom: 14, duration: 1200 });
        // نمایش نشانگر موقعیت کاربر با GeoJSON layer
        if (mapRef.getSource("vs-user-location")) {
          (mapRef.getSource("vs-user-location") as import("maplibre-gl").GeoJSONSource).setData({
            type: "FeatureCollection",
            features: [{ type: "Feature", geometry: { type: "Point", coordinates: [longitude, latitude] }, properties: {} }],
          });
        } else {
          mapRef.addSource("vs-user-location", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [longitude, latitude] }, properties: {} }] },
          });
          mapRef.addLayer({
            id: "vs-user-location-dot",
            type: "circle",
            source: "vs-user-location",
            paint: {
              "circle-radius": 7,
              "circle-color": "#2563eb",
              "circle-stroke-width": 2.5,
              "circle-stroke-color": "#ffffff",
            },
          });
        }
        toast.success("موقعیت شما نمایش داده شد");
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) toast.error("دسترسی به موقعیت رد شد؛ لطفاً از تنظیمات مرورگر اجازه دهید");
        else if (err.code === err.POSITION_UNAVAILABLE) toast.error("موقعیت شما در دسترس نیست");
        else toast.error("دریافت موقعیت ناموفق بود؛ دوباره تلاش کنید");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  }, [map]);

  const btnBase =
    "grid place-items-center w-10 h-10 bg-white text-stone-800 transition-colors hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-40";
  const detail = !showGeolocation; // صفحه جزئیات: تمام‌صفحه، لایه، زوم
  const knob = "grid h-8 w-8 place-items-center rounded-full transition-colors";

  return (
    <div
      className={cn("absolute z-30 flex flex-col items-center gap-2.5", className ?? "right-3 top-1/2 -translate-y-1/2")}
      role="toolbar"
      aria-label="کنترل‌های نقشه"
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className={cn("flex flex-col divide-y overflow-hidden rounded-full shadow-md", detail && "order-3")}>
        <button type="button" className={btnBase} onClick={zoomIn} disabled={!map} aria-label="بزرگ‌نمایی" title="بزرگ‌نمایی"><Plus className="h-5 w-5" /></button>
        <button type="button" className={btnBase} onClick={zoomOut} disabled={!map} aria-label="کوچک‌نمایی" title="کوچک‌نمایی"><Minus className="h-5 w-5" /></button>
      </div>

      {showLayers && (
        <button
          type="button"
          onClick={toggleSatellite}
          disabled={!map || satelliteLoading}
          aria-busy={satelliteLoading}
          aria-pressed={satellite}
          aria-label="نمای ماهواره‌ای"
          title={satelliteLoading ? "در حال بارگذاری لایه نقشه" : satellite ? "نمای نقشه" : "نمای ماهواره‌ای"}
          className={cn("flex flex-col rounded-full bg-[#3a3a3c] p-0.5 shadow-md disabled:opacity-60", detail && "order-2")}
        >
          <span className={cn(knob, satellite ? "bg-white text-stone-900" : "text-white")}>
            {satelliteLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Satellite className="h-5 w-5" />}
          </span>
          <span className={cn(knob, satellite ? "text-white" : "bg-white text-stone-900")}><MapIcon className="h-5 w-5" /></span>
        </button>
      )}

      {showFullscreen && (
        <button type="button" className={cn(btnBase, "rounded-xl shadow-md", detail && "order-1")} onClick={toggleFullscreen} aria-label={isFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"} title={isFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"}>
          {isFullscreen ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
        </button>
      )}

      {showGeolocation && (
        <button type="button" className="grid h-10 w-10 place-items-center rounded-full bg-[#3a3a3c] text-white shadow-md disabled:opacity-40" onClick={locateMe} disabled={!map || locating} aria-label="موقعیت من" title="موقعیت من">
          {locating ? <Loader2 className="h-5 w-5 animate-spin" /> : <LocateFixed className="h-5 w-5" />}
        </button>
      )}
    </div>
  );
}
