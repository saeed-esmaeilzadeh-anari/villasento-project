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

import { useState, useCallback, useEffect, useRef } from "react";
import type { Map as MLMap } from "maplibre-gl";
import {
  Plus, Minus, Maximize2, Minimize2, Layers, LocateFixed, Loader2,
} from "lucide-react";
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
  layerOptions?: { id: string; label: string; apply: () => void }[];
  /** جهت کنترل‌ها: راست (پیش‌فرض دسکتاپ) */
  className?: string;
};

export function MapControls({
  map,
  containerRef,
  showFullscreen = true,
  showLayers = true,
  showGeolocation = true,
  layerOptions = [],
  className,
}: MapControlsProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [layerOpen, setLayerOpen] = useState(false);
  const [activeLayer, setActiveLayer] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const layerMenuRef = useRef<HTMLDivElement | null>(null);

  // sync fullscreen state on ESC / browser fullscreen change
  useEffect(() => {
    const handler = () => {
      const container = containerRef?.current;
      if (container) setIsFullscreen(document.fullscreenElement === container);
    };
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, [containerRef]);

  useEffect(() => {
    if (!layerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!layerMenuRef.current?.contains(event.target as Node)) setLayerOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLayerOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [layerOpen]);

  const zoomIn = useCallback(() => {
    map?.zoomIn({ duration: 300 });
  }, [map]);

  const zoomOut = useCallback(() => {
    map?.zoomOut({ duration: 300 });
  }, [map]);

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef?.current;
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
    "grid place-items-center w-9 h-9 rounded-lg bg-white shadow-[0_1px_4px_rgba(0,0,0,0.18)] border border-black/[0.06] text-stone-700 transition-colors hover:bg-stone-50 active:bg-stone-100 disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div
      className={cn(
        "absolute z-30 flex flex-col gap-1.5 pointer-events-auto",
        className ?? "right-2.5 top-2.5",
      )}
      role="toolbar"
      aria-label="کنترل‌های نقشه"
      // جلوگیری از انتشار رویداد به نقشه زیرین
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* Zoom In */}
      <button type="button" className={btnBase} onClick={zoomIn} disabled={!map} aria-label="بزرگ‌نمایی" title="بزرگ‌نمایی">
        <Plus className="h-4 w-4" />
      </button>

      {/* Zoom Out */}
      <button type="button" className={btnBase} onClick={zoomOut} disabled={!map} aria-label="کوچک‌نمایی" title="کوچک‌نمایی">
        <Minus className="h-4 w-4" />
      </button>

      {/* Layer switching */}
      {showLayers && layerOptions.length > 1 && (
        <div className="relative" ref={layerMenuRef}>
          <button
            type="button"
            className={btnBase}
            onClick={() => setLayerOpen((v) => !v)}
            aria-label="تغییر لایه نقشه"
            aria-expanded={layerOpen}
            title="تغییر لایه نقشه"
          >
            <Layers className="h-4 w-4" />
          </button>
          {layerOpen && (
            <div className="absolute top-full mt-1 right-0 rounded-lg border bg-white shadow-md py-1 min-w-[8rem]" dir="rtl">
              {layerOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={cn(
                    "w-full text-right px-3 py-1.5 text-xs font-bold transition-colors hover:bg-stone-50",
                    activeLayer === opt.id && "bg-primary/10 text-primary",
                  )}
                  onClick={() => { opt.apply(); setActiveLayer(opt.id); setLayerOpen(false); }}
                  aria-pressed={activeLayer === opt.id}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fullscreen */}
      {showFullscreen && (
        <button type="button" className={btnBase} onClick={toggleFullscreen} aria-label={isFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"} title={isFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"}>
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      )}

      {/* My Location */}
      {showGeolocation && (
        <button type="button" className={btnBase} onClick={locateMe} disabled={!map || locating} aria-label="موقعیت من" title="موقعیت من">
          {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
