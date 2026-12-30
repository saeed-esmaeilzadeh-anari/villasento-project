"use client";

/**
 * نقشه نتایج اقامتگاه‌ها — MapLibre GL با کاشی‌های برداری بدون کلید.
 * - خوشه‌بندی داخلی MapLibre (GeoJSON source با cluster) + حباب‌های تعداد فارسی
 * - مارکرهای قیمت DOM برای اقامتگاه‌های تکی (سبک جاباما)
 * - همگام‌سازی دوطرفه با لیست: hover/کلیک کارت ⇄ مارکر
 * - «جستجوی این ناحیه» با bbox واقعی viewport
 * - بدون مختصات/بدون کلید API هرگز نمی‌شکند (fallback رستری امن)
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { GeoJSONSource, LngLatBounds, Popup as MLPopup } from "maplibre-gl";
import { MapLibreMap, type MapLibreApi } from "@/components/site/MapLibreMap";
import { faNum } from "@/lib/fa";
import { Loader2, Crosshair, LocateFixed, Search, Plus, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";

export type StayMapPin = {
  id: string;
  lat: number;
  lng: number;
  title: string;
  price: number; // nightly base price (toman)
  image: string | null;
  slug?: string | null; // used for the popup detail link (/stay/{slug})
};

export type MapBBox = { minLat: number; maxLat: number; minLng: number; maxLng: number };

/** پیش‌فرض: محور جاده سنتو / میان ولایت (محدوده فعالیت واقعی ویلاسنتو) */
export const STAY_FALLBACK_BBOX: MapBBox = {
  minLat: 36.4665, maxLat: 36.5763,
  minLng: 59.3368, maxLng: 59.4498,
};

const SRC = "vs-stays";
const CLUSTER_MAX_ZOOM = 13;
const CLUSTER_RADIUS = 55;

/** ۸۵۰۰۰۰ → «۸۵۰ه» | ۱۲۰۰۰۰۰ → «۱٫۲م» — برچسب فشرده مارکر قیمت */
function compactFaPrice(n: number): string {
  if (n >= 1_000_000) {
    const v = n / 1_000_000;
    return `${faNum(Math.round(v * 10) / 10).replace("٫0", "")}م`;
  }
  if (n >= 1000) return `${faNum(Math.max(1, Math.round(n / 1000)))}ه`;
  return faNum(n);
}

type MarkerEntry = {
  marker: any;
  el: HTMLDivElement;
  kind: "pin" | "cluster";
  id: string;        // property id (pin) or cluster key
  count?: number;    // cluster count
};

/** متناسب با تعداد: data-count-gte برای اندازه پروپوزشنال کلاستر */
function clusterSizeAttrs(count: number): string {
  if (count >= 100) return ' data-count-gte="100" data-count-gte="50" data-count-gte="10"';
  if (count >= 50) return ' data-count-gte="50" data-count-gte="10"';
  if (count >= 10) return ' data-count-gte="10"';
  return "";
}

export function StayMap({
  pins,
  selectedId,
  onSelectPin,
  onHoverPin,
  onSearchBounds,
  focus,
  initialBounds,
  height = "100%",
  className,
}: {
  pins: StayMapPin[];
  selectedId: string | null;
  onSelectPin?: (id: string) => void;
  onHoverPin?: (id: string | null) => void;
  onSearchBounds?: (b: MapBBox) => void;
  focus?: { lat: number; lng: number; zoom?: number } | null;
  initialBounds?: MapBBox | null;
  height?: number | string;
  className?: string;
}) {
  const apiRef = useRef<MapLibreApi | null>(null);
  const markersRef = useRef<Map<string, MarkerEntry>>(new Map());
  const popupRef = useRef<MLPopup | null>(null);
  const fittedRef = useRef(false);
  const lastDataSig = useRef("");
  const [ready, setReady] = useState(false);
  const [visibleCount, setVisibleCount] = useState(0);

  // keep latest callbacks/props without re-binding map events (synced in effects)
  const pinsRef = useRef(pins);
  const selectedRef = useRef(selectedId);
  const onSelectRef = useRef(onSelectPin);
  const onHoverRef = useRef(onHoverPin);
  const onSearchBoundsRef = useRef(onSearchBounds);
  useEffect(() => {
    pinsRef.current = pins;
    selectedRef.current = selectedId;
    onSelectRef.current = onSelectPin;
    onHoverRef.current = onHoverPin;
    onSearchBoundsRef.current = onSearchBounds;
  }, [pins, selectedId, onSelectPin, onHoverPin, onSearchBounds]);

  const makeStayPopupContent = useCallback((pin: StayMapPin, href: string): HTMLDivElement => {
    const root = document.createElement("div");
    root.dir = "rtl";
    root.style.minWidth = "180px";
    root.style.maxWidth = "240px";
    root.style.fontFamily = "inherit";

    if (pin.image && (/^https:\/\//i.test(pin.image) || pin.image.startsWith("/"))) {
      const image = document.createElement("img");
      image.src = pin.image;
      image.alt = "تصویر " + pin.title;
      image.loading = "lazy";
      image.style.width = "100%";
      image.style.height = "110px";
      image.style.objectFit = "cover";
      image.style.borderRadius = "9px";
      image.style.marginBottom = "7px";
      root.appendChild(image);
    }

    const title = document.createElement("a");
    title.href = href;
    title.textContent = pin.title?.trim() || "اقامتگاه";
    title.style.display = "block";
    title.style.color = "#17232a";
    title.style.fontWeight = "900";
    title.style.fontSize = "13px";
    title.style.lineHeight = "1.8";
    title.style.textDecoration = "none";
    root.appendChild(title);

    if (pin.price > 0) {
      const price = document.createElement("div");
      price.textContent = `${faNum(pin.price.toLocaleString("en-US").replace(/,/g, "٬"))} تومان / شب`;
      price.style.color = "#226f87";
      price.style.fontSize = "12px";
      price.style.fontWeight = "900";
      price.style.marginTop = "5px";
      root.appendChild(price);
    }

    const link = document.createElement("a");
    link.href = href;
    link.textContent = "مشاهده اقامتگاه";
    link.style.display = "inline-block";
    link.style.marginTop = "8px";
    link.style.padding = "4px 10px";
    link.style.border = "1px solid #226f87";
    link.style.borderRadius = "8px";
    link.style.color = "#226f87";
    link.style.fontWeight = "800";
    link.style.fontSize = "11px";
    link.style.textDecoration = "none";
    root.appendChild(link);
    return root;
  }, []);

  const openStayPopup = useCallback((pin: StayMapPin) => {
    const api = apiRef.current;
    if (!api) return;
    popupRef.current?.remove();
    popupRef.current = null;
    const href = `/stay/${encodeURIComponent(pin.slug || pin.id)}`;
    popupRef.current = new api.lib.Popup({
      closeButton: true,
      closeOnClick: true,
      maxWidth: "250px",
      offset: 12,
    })
      .setLngLat([pin.lng, pin.lat])
      .setDOMContent(makeStayPopupContent(pin, href))
      .addTo(api.map);
  }, [makeStayPopupContent]);

  const makePinEl = useCallback((pin: StayMapPin): HTMLDivElement => {
    const el = document.createElement("div");
    el.className = "vs-pill";
    el.innerHTML = `<span>${compactFaPrice(pin.price)}</span>`;
    el.title = pin.title;
    el.addEventListener("click", (e) => { e.stopPropagation(); onSelectRef.current?.(pin.id); openStayPopup(pin); });
    el.addEventListener("mouseenter", () => onHoverRef.current?.(pin.id));
    el.addEventListener("mouseleave", () => onHoverRef.current?.(null));
    return el;
  }, [openStayPopup]);

  const makeClusterEl = useCallback((count: number): HTMLDivElement => {
    const el = document.createElement("div");
    el.className = "vs-cluster";
    el.innerHTML = `<span${clusterSizeAttrs(count)}>${faNum(count)}</span>`;
    return el;
  }, []);

  const redraw = useCallback(() => {
    const { map } = apiRef.current ?? {};
    if (!map || !map.isStyleLoaded()) return;
    const src = map.getSource(SRC) as GeoJSONSource | undefined;
    const mklib = apiRef.current?.lib;
    if (!src || !mklib) return;

    type Feat = {
      geometry: { coordinates: [number, number] };
      properties: { cluster?: boolean; cluster_id?: number; point_count?: number; id?: string; price?: number; title?: string; image?: string | null };
    };
    const feats = map.querySourceFeatures(SRC) as unknown as Feat[];
    const seen = new Map<string, boolean>();
    let visible = 0;

    for (const f of feats) {
      const [lng, lat] = f.geometry.coordinates;
      if (f.properties.cluster) {
        const key = `c${f.properties.cluster_id}`;
        const count = f.properties.point_count ?? 0;
        visible += count;
        const existing = markersRef.current.get(key);
        if (existing) {
          if (existing.count !== count) {
            existing.count = count;
            existing.el.innerHTML = `<span${clusterSizeAttrs(count)}>${faNum(count)}</span>`;
          }
        } else {
          const el = makeClusterEl(count);
          const marker = new mklib.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
          const clusterId = f.properties.cluster_id!;
          el.addEventListener("click", async (e) => {
            e.stopPropagation();
            const s = (apiRef.current?.map.getSource(SRC) as GeoJSONSource | undefined);
            if (!s || clusterId == null) return;
            try {
              const z = await s.getClusterExpansionZoom(clusterId);
              apiRef.current?.map.easeTo({ center: [lng, lat], zoom: Math.min(17, z), duration: 500 });
            } catch { apiRef.current?.map.easeTo({ center: [lng, lat], zoom: apiRef.current.map.getZoom() + 2 }); }
          });
          markersRef.current.set(key, { marker, el, kind: "cluster", id: key, count });
        }
        seen.set(key, true);
      } else {
        const id = f.properties.id;
        if (!id) continue;
        const key = `p${id}`;
        visible += 1;
        if (!markersRef.current.has(key)) {
          const el = makePinEl({
            id,
            lat,
            lng,
            title: f.properties.title ?? "",
            price: f.properties.price ?? 0,
            image: f.properties.image ?? null,
          });
          const marker = new mklib.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
          markersRef.current.set(key, { marker, el, kind: "pin", id });
        }
        seen.set(key, true);
      }
    }

    // remove markers no longer rendered (moved out of viewport / clustered)
    for (const [key, entry] of markersRef.current) {
      if (!seen.has(key)) {
        entry.marker.remove();
        markersRef.current.delete(key);
      }
    }
    setVisibleCount(visible);
  }, [makePinEl, makeClusterEl]);

  // push pins into the clustered source + first fit
  const syncData = useCallback(() => {
    const { map } = apiRef.current ?? {};
    if (!map) return;
    const src = map.getSource(SRC) as GeoJSONSource | undefined;
    if (!src) return;
    const list = pinsRef.current;
    const geojson = {
      type: "FeatureCollection" as const,
      features: list.map((p) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
        properties: { id: p.id, price: p.price, title: p.title, image: p.image },
      })),
    };
    const sig = JSON.stringify(geojson.features.map((f) => [f.properties.id, f.properties.price]));
    if (sig === lastDataSig.current) { redraw(); return; }
    lastDataSig.current = sig;
    src.setData(geojson as never);
    redraw();
    // fit once per mount so user-controlled viewport is never hijacked afterwards
    if (!fittedRef.current && list.length > 0) {
      fittedRef.current = true;
      const b = initialBounds ?? boundsOfPins(list) ?? STAY_FALLBACK_BBOX;
      map.fitBounds(
        [[b.minLng, b.minLat], [b.maxLng, b.maxLat]],
        { padding: { top: 60, bottom: 60, left: 60, right: 60 }, duration: 0, maxZoom: 14 }
      );
    }
  }, [redraw, initialBounds]);

  const onMapReady = useCallback((api: MapLibreApi) => {
    apiRef.current = api;
    const { map } = api;
    map.addSource(SRC, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      cluster: true,
      clusterRadius: CLUSTER_RADIUS,
      clusterMaxZoom: CLUSTER_MAX_ZOOM,
      // pins keep their own stable ids across clustering updates
      generateId: false,
    });
    const update = () => syncData();
    map.on("sourcedata", (e: { sourceId?: string; isSourceLoaded?: boolean }) => {
      if (e.sourceId === SRC && map.isSourceLoaded(SRC)) update();
    });
    map.on("moveend", update);
    map.on("zoomend", update);
    // کلیک روی فضای خالی نقشه → پاک‌کردن انتخاب فعلی (رفتار جاباما)
    map.on("click", () => {
      onHoverRef.current?.(null);
      onSelectRef.current?.("");
    });
    setReady(true);
    update();
  }, [syncData]);

  // react to pins arriving/changing after mount
  useEffect(() => { syncData(); }, [pins, syncData]);

  // selected pill highlight + keep it in view
  useEffect(() => {
    for (const [key, entry] of markersRef.current) {
      if (entry.kind !== "pin") continue;
      const sel = key === `p${selectedId}`;
      entry.el.classList.toggle("sel", sel); // styling via .vs-pill.sel (globals.css)
    }
    const { map } = apiRef.current ?? {};
    if (selectedId && map) {
      const pin = pins.find((p) => p.id === selectedId);
      if (pin) {
        const b = map.getBounds() as LngLatBounds;
        const inView = b && pin.lng >= b.getWest() && pin.lng <= b.getEast() && pin.lat >= b.getSouth() && pin.lat <= b.getNorth();
        if (!inView) map.easeTo({ center: [pin.lng, pin.lat], duration: 450 });
      }
    }
  }, [selectedId, pins]);

  // programmatic focus (e.g. region header fly)
  useEffect(() => {
    const { map } = apiRef.current ?? {};
    if (!map || !focus) return;
    map.flyTo({ center: [focus.lng, focus.lat], zoom: focus.zoom ?? 13, duration: 700 });
  }, [focus]);

  const searchHere = (e: React.MouseEvent) => {
    e.stopPropagation();
    const { map } = apiRef.current ?? {};
    if (!map) return;
    const b = map.getBounds() as LngLatBounds;
    onSearchBoundsRef.current?.({
      minLat: b.getSouth(), maxLat: b.getNorth(), minLng: b.getWest(), maxLng: b.getEast(),
    });
  };

  const backToArea = () => {
    const { map } = apiRef.current ?? {};
    if (!map) return;
    const b = initialBounds ?? STAY_FALLBACK_BBOX;
    map.fitBounds([[b.minLng, b.minLat], [b.maxLng, b.maxLat]], { padding: { top: 60, bottom: 60, left: 60, right: 60 }, duration: 500, maxZoom: 14 });
  };

  const locateMe = () => {
    const { map } = apiRef.current ?? {};
    if (!map || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      map.easeTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14, duration: 600 });
    }, () => undefined, { timeout: 5000 });
  };

  const zoomIn = () => apiRef.current?.map.zoomIn({ duration: 250 });
  const zoomOut = () => apiRef.current?.map.zoomOut({ duration: 250 });

  /** «N اقامتگاه» — دکمه ججیگا: جاگذاری همه اقامتگاه‌ها در کادر نقشه */
  const fitAllPins = () => {
    const { map } = apiRef.current ?? {};
    if (!map) return;
    const b = boundsOfPins(pinsRef.current) ?? STAY_FALLBACK_BBOX;
    map.fitBounds(
      [[b.minLng, b.minLat], [b.maxLng, b.maxLat]],
      { padding: { top: 60, bottom: 60, left: 60, right: 60 }, duration: 450, maxZoom: 14 }
    );
  };

  return (
    <div className={`relative rounded-2xl overflow-hidden border isolate bg-muted ${className ?? ""}`} style={{ height }} data-ready={ready}>
      <MapLibreMap
        onReady={onMapReady}
        zoom={12}
        minZoom={5}
        maxZoom={18}
        className="absolute inset-0"
        ariaLabel="نقشه اقامتگاه‌ها"
      />

      {!ready && (
        <div className="absolute inset-0 grid place-items-center bg-muted z-[20]">
          <div className="flex items-center gap-2 text-xs text-muted-foreground font-bold">
            <Loader2 className="h-4 w-4 animate-spin text-primary" /> در حال بارگذاری نقشه…
          </div>
        </div>
      )}

      {ready && (
        <div className="absolute top-2 right-2 z-[500] flex items-center gap-1.5">
          {onSearchBounds && (
            <Button size="sm" variant="secondary" className="shadow-md text-xs font-bold h-8" onClick={searchHere}>
              <Search className="h-3.5 w-3.5" /> جستجوی این ناحیه
            </Button>
          )}
        </div>
      )}

      <div className="absolute top-2 left-2 z-[500] flex flex-col gap-1.5">
        <Button size="icon" variant="secondary" className="shadow-md h-8 w-8" onClick={locateMe} aria-label="موقعیت من">
          <Crosshair className="h-4 w-4" />
        </Button>
        <Button size="icon" variant="secondary" className="shadow-md h-8 w-8" onClick={backToArea} aria-label="بازگشت به محدوده" title="بازگشت به محدوده جاده سنتو">
          <LocateFixed className="h-4 w-4" />
        </Button>
        {/* بزرگ‌نمایی/کوچک‌نمایی مثل ججیگا */}
        <Button size="icon" variant="secondary" className="shadow-md h-8 w-8" onClick={zoomIn} aria-label="بزرگ‌نمایی نقشه">
          <Plus className="h-4 w-4" />
        </Button>
        <Button size="icon" variant="secondary" className="shadow-md h-8 w-8" onClick={zoomOut} aria-label="کوچک‌نمایی نقشه">
          <Minus className="h-4 w-4" />
        </Button>
      </div>

      {ready && pins.length > 0 && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); fitAllPins(); }}
          className="absolute bottom-3 right-3 z-[500] rounded-full bg-black/70 backdrop-blur text-white text-[11px] font-black px-4 py-1.5 shadow-lg transition-colors hover:bg-black/85"
          dir="rtl"
          aria-label={`نمایش همه ${pins.length} اقامتگاه در کادر نقشه`}
          title="نمایش همه اقامتگاه‌ها روی نقشه"
        >
          {faNum(pins.length)} اقامتگاه
        </button>
      )}
      {ready && pins.length === 0 && (
        <div className="absolute inset-x-6 top-1/2 -translate-y-1/2 z-[500] rounded-xl bg-white/95 dark:bg-card/95 shadow-lg border text-center text-xs font-bold text-muted-foreground px-4 py-3 pointer-events-none" dir="rtl">
          اقامتگاهی با مختصات ثبت‌شده در این ناحیه نیست
        </div>
      )}
    </div>
  );
}

function boundsOfPins(list: StayMapPin[]): MapBBox | null {
  if (!list.length) return null;
  const lats = list.map((p) => p.lat);
  const lngs = list.map((p) => p.lng);
  return { minLat: Math.min(...lats), maxLat: Math.max(...lats), minLng: Math.min(...lngs), maxLng: Math.max(...lngs) };
}

/** نقشه کوچک موقعیت اقامتگاه (صفحه جزئیات) — یک مارکر قیمت واقعی */
export function StayLocationMap({
  lat,
  lng,
  price,
  height = 260,
  className,
}: {
  lat: number;
  lng: number;
  price?: number;
  height?: number | string;
  className?: string;
}) {
  const mapRef = useRef<MapLibreApi["map"] | null>(null);
  const onReady = useCallback((api: MapLibreApi) => {
    mapRef.current = api.map;
    const el = document.createElement("div");
    el.className = "vs-pill sel";
    el.innerHTML = `<span>${price ? compactFaPrice(price) : "★"}</span>`;
    el.style.cursor = "default";
    new api.lib.Marker({ element: el }).setLngLat([lng, lat]).addTo(api.map);
    api.map.easeTo({ center: [lng, lat], zoom: 14 });
  }, [lng, lat, price]);

  return (
    <div className={`relative rounded-2xl overflow-hidden border isolate bg-muted ${className ?? ""}`} style={{ height }}>
      <MapLibreMap
        center={[lat, lng]}
        zoom={14}
        scrollZoom={false}
        onReady={onReady}
        className="absolute inset-0"
        ariaLabel="نقشه موقعیت اقامتگاه"
      />
      <div className="absolute left-3 top-3 z-[500] flex flex-col gap-1.5" dir="ltr">
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); mapRef.current?.zoomIn(); }}
          aria-label="بزرگ‌نمایی نقشه"
          className="grid h-10 w-10 place-items-center rounded-xl border bg-background/95 text-foreground shadow-md backdrop-blur transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); mapRef.current?.zoomOut(); }}
          aria-label="کوچک‌نمایی نقشه"
          className="grid h-10 w-10 place-items-center rounded-xl border bg-background/95 text-foreground shadow-md backdrop-blur transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); mapRef.current?.easeTo({ center: [lng, lat], zoom: 14, duration: 350 }); }}
          aria-label="بازگشت به موقعیت اقامتگاه"
          className="grid h-10 w-10 place-items-center rounded-xl border bg-background/95 text-foreground shadow-md backdrop-blur transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Crosshair className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
