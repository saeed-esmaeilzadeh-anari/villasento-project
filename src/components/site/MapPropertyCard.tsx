"use client";

import { useEffect, type RefObject } from "react";
import { Star, X } from "lucide-react";
import type { MapLibreApi } from "@/components/site/MapLibreMap";
import { faNum } from "@/lib/fa";

export function homePinElement(): HTMLDivElement {
  const el = document.createElement("div");
  el.style.zIndex = "40";
  el.innerHTML = `<svg width="46" height="58" viewBox="0 0 46 58"><path d="M23 56S3 36 3 22a20 20 0 0 1 40 0c0 14-20 34-20 34z" fill="#c8000a" stroke="#fff" stroke-width="3"/><path d="M13 22l10-9 10 9M16 20v13h14V20M20 33v-8h6v8" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
  return el;
}

/** پین قرمز خانه روی نقطه انتخاب‌شده */
export function useHomePin(apiRef: RefObject<MapLibreApi | null>, point: { lat: number; lng: number } | null | undefined, ready: boolean) {
  const lat = point?.lat;
  const lng = point?.lng;
  useEffect(() => {
    const api = apiRef.current;
    if (!ready || !api || lat == null || lng == null) return;
    const marker = new api.lib.Marker({ element: homePinElement(), anchor: "bottom" }).setLngLat([lng, lat]).addTo(api.map);
    return () => { marker.remove(); };
  }, [apiRef, lat, lng, ready]);
}

export type MapCardData = {
  title?: string; href: string; image?: string | null; price?: number | string | null;
  bedrooms?: number | null; area?: number | null; capacity?: number | null;
  rating?: number | null; reviewCount?: number | null;
};

/** کارت اقامتگاه در گوشه پایین راست نقشه */
export function MapPropertyCard({ data, onClose }: { data: MapCardData; onClose: () => void }) {
  const facts = [
    data.bedrooms ? `${faNum(data.bedrooms)} خوابه` : "",
    data.area ? `${faNum(data.area)} متر` : "",
    data.capacity ? `تا ${faNum(data.capacity)} مهمان` : "",
  ].filter(Boolean).join(" . ");
  return (
    <div dir="rtl" className="absolute bottom-8 right-3 z-[700] flex h-32 w-[min(33rem,calc(100%-1.5rem))] overflow-hidden rounded-3xl bg-white text-stone-800 shadow-xl">
      {data.image && <img src={data.image} alt={data.title ?? ""} className="h-full w-32 shrink-0 object-cover" />}
      <a href={data.href} className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 py-3 pr-3 pl-10">
        <strong className="truncate text-base">{data.title}</strong>
        <span className="flex flex-wrap gap-x-3 text-sm text-stone-500">
          {facts}
          {!!data.rating && (
            <span className="inline-flex items-center gap-1">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              {faNum(Math.round(data.rating * 10) / 10)}
              {!!data.reviewCount && ` (${faNum(data.reviewCount)} نظر)`}
            </span>
          )}
        </span>
        {!!data.price && (
          <b className="text-sm">{typeof data.price === "number" ? `هر شب از ${faNum(data.price.toLocaleString("en-US"))} تومان` : data.price}</b>
        )}
      </a>
      <button type="button" onClick={onClose} aria-label="بستن" className="absolute left-3 top-3"><X className="h-5 w-5" /></button>
    </div>
  );
}
