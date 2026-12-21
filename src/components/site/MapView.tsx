"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Crosshair,
  LocateFixed,
  Loader2,
  Minus,
  Plus,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { faNum } from "@/lib/fa";
import { MapLibreMap, type MapLibreApi } from "@/components/site/MapLibreMap";
import {
  geocodeSearchFa,
  reverseGeocodeFa,
  type GeocodeHit,
} from "@/lib/maps/geocoding";
import type { MapProviderId } from "@/lib/maps/map-provider";
import type { LngLatRing } from "@/lib/geo/geojson";
import type { GeoJSONSource } from "maplibre-gl";

export type MapPin = {
  id: string;
  lat: number;
  lng: number;
  title?: string;
  image?: string | null;
  price?: string;
  ptype?: string;
  href?: string;
};

export type MapBBox = {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
};

/** Approximate property boundary overlay (GeoJSON ring or {ring, areaM2}). */
export type MapBoundary =
  | { ring: LngLatRing; areaM2?: number | null }
  | LngLatRing
  | null;

export const SANTOO_FALLBACK_BBOX: MapBBox = {
  minLat: 36.4665,
  maxLat: 36.5763,
  minLng: 59.3368,
  maxLng: 59.4498,
};

const TYPE_STYLE: Record<string, { color: string; label: string }> = {
  GARDEN: { color: "#4b8b45", label: "باغ" },
  VILLA: { color: "#2d7b95", label: "ویلا" },
  GARDEN_VILLA: { color: "#226f87", label: "باغ‌ویلا" },
  HOUSE: { color: "#bd7549", label: "خانه" },
  APARTMENT: { color: "#536c78", label: "آپارتمان" },
  LAND: { color: "#8d795f", label: "زمین" },
};
const DEFAULT_STYLE = { color: "#2d7b95", label: "ملک" };

type MarkerEntry = {
  marker: any;
  element: HTMLButtonElement;
  id: string | null;
};

function getBounds(map: MapLibreApi["map"]): MapBBox {
  const bounds = map.getBounds();
  return {
    minLat: bounds.getSouth(),
    maxLat: bounds.getNorth(),
    minLng: bounds.getWest(),
    maxLng: bounds.getEast(),
  };
}

function getPropertyHref(pin: MapPin): string {
  const legacy = pin.href?.startsWith("#/") ? pin.href.slice(1) : pin.href;
  return legacy?.startsWith("/property/")
    ? legacy
    : "/property/" + encodeURIComponent(pin.id);
}

function makeMarkerElement(
  label: string,
  color: string,
  className = "vs-map-pin"
): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.style.setProperty("--vs-pin-color", color);
  element.setAttribute("aria-label", label);
  const text = document.createElement("span");
  text.textContent = label;
  element.appendChild(text);
  return element;
}

function makePopupContent(pin: MapPin, color: string): HTMLDivElement {
  const root = document.createElement("div");
  root.dir = "rtl";
  root.style.minWidth = "190px";
  root.style.maxWidth = "260px";
  root.style.fontFamily = "inherit";

  if (
    pin.image &&
    (/^https:\/\//i.test(pin.image) || pin.image.startsWith("/"))
  ) {
    const image = document.createElement("img");
    image.src = pin.image;
    image.alt = pin.title ? "تصویر " + pin.title : "تصویر آگهی ملک";
    image.loading = "lazy";
    image.style.width = "100%";
    image.style.height = "112px";
    image.style.objectFit = "cover";
    image.style.borderRadius = "9px";
    image.style.marginBottom = "7px";
    root.appendChild(image);
  }

  const title = document.createElement("a");
  title.href = getPropertyHref(pin);
  title.textContent = pin.title?.trim() || "آگهی ملک";
  title.style.display = "block";
  title.style.color = "#17232a";
  title.style.fontWeight = "900";
  title.style.fontSize = "13px";
  title.style.lineHeight = "1.8";
  title.style.textDecoration = "none";
  root.appendChild(title);

  if (pin.price) {
    const price = document.createElement("div");
    price.textContent = pin.price;
    price.style.color = color;
    price.style.fontSize = "12px";
    price.style.fontWeight = "900";
    price.style.marginTop = "5px";
    root.appendChild(price);
  }

  const link = document.createElement("a");
  link.href = getPropertyHref(pin);
  link.textContent = "مشاهده آگهی";
  link.style.display = "inline-block";
  link.style.marginTop = "8px";
  link.style.padding = "4px 10px";
  link.style.border = "1px solid " + color;
  link.style.borderRadius = "8px";
  link.style.color = color;
  link.style.fontWeight = "800";
  link.style.fontSize = "11px";
  link.style.textDecoration = "none";
  root.appendChild(link);
  return root;
}

/**
 * Shared property map for search, listing location selection and property
 * details. Renders through the provider-independent MapLibre engine
 * (OpenFreeMap primary, keyless); a safe raster fallback keeps development
 * environments working when no vector provider is reachable.
 */
export function MapView({
  pins,
  center,
  zoom = 12,
  height = 380,
  picker = false,
  picked,
  onPick,
  onSelect,
  selectedId,
  onBoundsChange,
  onSearchArea,
  showSearchArea,
  initialBounds,
  enableRegionSearch = true,
  focus,
  boundary = null,
  onPickClear,
}: {
  pins?: MapPin[];
  center?: [number, number];
  zoom?: number;
  height?: number | string;
  picker?: boolean;
  picked?: { lat: number; lng: number } | null;
  onPick?: (pos: { lat: number; lng: number }) => void;
  onSelect?: (id: string) => void;
  selectedId?: string | null;
  onBoundsChange?: (bounds: MapBBox) => void;
  onSearchArea?: (bounds: MapBBox) => void;
  showSearchArea?: boolean;
  initialBounds?: MapBBox | null;
  enableRegionSearch?: boolean;
  focus?: { lat: number; lng: number; zoom?: number } | null;
  /** approximate property boundary (GeoJSON polygon ring) to overlay */
  boundary?: MapBoundary;
  /** picker mode: clears the selected position (clear button rendered when provided) */
  onPickClear?: () => void;
}) {
  const apiRef = useRef<MapLibreApi | null>(null);
  const boundaryRef = useRef<MapBoundary>(boundary);
  const markerEntriesRef = useRef<MarkerEntry[]>([]);
  const pickedMarkerRef = useRef<any>(null);
  const popupRef = useRef<any>(null);
  const selectedOverlayRef = useRef<any>(null);

  const pinsRef = useRef<MapPin[]>(pins ?? []);
  const pickedRef = useRef(picked ?? null);
  const selectedRef = useRef(selectedId ?? null);
  const onPickRef = useRef(onPick);
  const onSelectRef = useRef(onSelect);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const onSearchAreaRef = useRef(onSearchArea);

  const [ready, setReady] = useState(false);
  const [provider, setProvider] = useState<MapProviderId | null>(null);
  const [regionQ, setRegionQ] = useState("");
  const [regionOpen, setRegionOpen] = useState(false);
  const [pickedAddress, setPickedAddress] = useState<string | null>(null);
  const [photonHits, setPhotonHits] = useState<GeocodeHit[]>([]);

  useEffect(() => {
    pinsRef.current = pins ?? [];
    pickedRef.current = picked ?? null;
    selectedRef.current = selectedId ?? null;
    boundaryRef.current = boundary;
    onPickRef.current = onPick;
    onSelectRef.current = onSelect;
    onBoundsChangeRef.current = onBoundsChange;
    onSearchAreaRef.current = onSearchArea;
  }, [
    pins,
    picked,
    selectedId,
    boundary,
    onPick,
    onSelect,
    onBoundsChange,
    onSearchArea,
  ]);

  const { data: regionHits, isFetching: regionFetching } = useQuery({
    queryKey: ["regions-map-search", regionQ],
    queryFn: () =>
      api.get<{
        items: {
          id: string;
          name: string;
          nameEn: string;
          typeLabel: string;
          path: string;
          lat: number | null;
          lng: number | null;
          geoStatus: string;
        }[];
      }>("/api/regions?q=" + encodeURIComponent(regionQ)),
    enabled: enableRegionSearch && regionOpen && regionQ.trim().length >= 2,
    staleTime: 60 * 1000,
  });

  const hits = useMemo(
    () => (regionQ.trim().length >= 2 ? regionHits?.items ?? [] : []),
    [regionHits, regionQ]
  );

  const removePickedMarker = useCallback(() => {
    try {
      pickedMarkerRef.current?.remove();
    } catch {
      /* map already disposed */
    }
    pickedMarkerRef.current = null;
  }, []);

  const drawPickedMarker = useCallback(
    (api: MapLibreApi, position: { lat: number; lng: number } | null) => {
      removePickedMarker();
      if (!position) return;
      const element = makeMarkerElement(
        "موقعیت انتخاب‌شده — قابل جابه‌جایی",
        "#2d7b95",
        "vs-map-pin selected"
      );
      const marker = new api.lib.Marker({
        element,
        anchor: "bottom",
        offset: [0, -4],
        draggable: true,
      })
        .setLngLat([position.lng, position.lat])
        .addTo(api.map);
      // drag-to-refine: the picked coordinate updates live (reverse address follows)
      marker.on("dragend", () => {
        const pos = marker.getLngLat();
        const next = { lat: pos.lat, lng: pos.lng };
        onPickRef.current?.(next);
        reverseGeocodeFa(next.lat, next.lng)
          .then((label) => setPickedAddress(label))
          .catch(() => undefined);
      });
      pickedMarkerRef.current = marker;
    },
    [removePickedMarker]
  );

  const drawPins = useCallback(
    (api: MapLibreApi, list: MapPin[]) => {
      for (const entry of markerEntriesRef.current) {
        try {
          entry.marker.remove();
        } catch {
          /* noop */
        }
      }
      markerEntriesRef.current = [];
      popupRef.current?.remove();
      popupRef.current = null;
      selectedOverlayRef.current?.remove();
      selectedOverlayRef.current = null;

      if (picker || !list.length) return;

      const map = api.map;
      const cell = Math.max(360 / Math.pow(2, map.getZoom() + 2), 0.0008);
      const buckets = new Map<string, MapPin[]>();
      for (const pin of list) {
        if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) continue;
        const key =
          String(Math.round(pin.lat / cell)) +
          ":" +
          String(Math.round(pin.lng / cell));
        const bucket = buckets.get(key) ?? [];
        bucket.push(pin);
        buckets.set(key, bucket);
      }

      for (const bucket of buckets.values()) {
        if (bucket.length > 1) {
          const lat =
            bucket.reduce((sum, pin) => sum + pin.lat, 0) / bucket.length;
          const lng =
            bucket.reduce((sum, pin) => sum + pin.lng, 0) / bucket.length;
          const element = makeMarkerElement(
            faNum(bucket.length),
            "#2d7b95",
            "vs-map-cluster"
          );
          const marker = new api.lib.Marker({ element, anchor: "center" })
            .setLngLat([lng, lat])
            .addTo(map);
          element.addEventListener("click", (event) => {
            event.stopPropagation();
            const lats = bucket.map((pin) => pin.lat);
            const lngs = bucket.map((pin) => pin.lng);
            map.fitBounds(
              [
                [Math.min(...lngs), Math.min(...lats)],
                [Math.max(...lngs), Math.max(...lats)],
              ],
              {
                padding: { top: 45, right: 45, bottom: 45, left: 45 },
                maxZoom: 16,
                duration: 450,
              }
            );
          });
          markerEntriesRef.current.push({ marker, element, id: null });
          continue;
        }

        const pin = bucket[0];
        const style = TYPE_STYLE[pin.ptype ?? ""] ?? DEFAULT_STYLE;
        const label = pin.price?.trim() || style.label;
        const element = makeMarkerElement(label, style.color);
        const marker = new api.lib.Marker({
          element,
          anchor: "bottom",
          offset: [0, -4],
        })
          .setLngLat([pin.lng, pin.lat])
          .addTo(map);
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          selectedRef.current = pin.id;
          onSelectRef.current?.(pin.id);
          popupRef.current?.remove();
          popupRef.current = new api.lib.Popup({
            closeButton: true,
            closeOnClick: true,
            maxWidth: "270px",
            offset: 15,
          })
            .setLngLat([pin.lng, pin.lat])
            .setDOMContent(makePopupContent(pin, style.color))
            .addTo(map);
        });
        if (selectedRef.current === pin.id) element.classList.add("selected");
        markerEntriesRef.current.push({ marker, element, id: pin.id });
      }

      // A selected listing can be hidden inside a nearby cluster. Draw a dedicated
      // selected marker above that cluster without rebuilding the complete map.
      const activePin = list.find((pin) => pin.id === selectedRef.current);
      const activeMarkerVisible =
        activePin &&
        markerEntriesRef.current.some((entry) => entry.id === activePin.id);
      if (activePin && !activeMarkerVisible) {
        const activeStyle = TYPE_STYLE[activePin.ptype ?? ""] ?? DEFAULT_STYLE;
        const element = makeMarkerElement(
          activePin.price?.trim() || activeStyle.label,
          activeStyle.color,
          "vs-map-pin selected"
        );
        selectedOverlayRef.current = new api.lib.Marker({
          element,
          anchor: "bottom",
          offset: [0, -4],
        })
          .setLngLat([activePin.lng, activePin.lat])
          .addTo(map);
      }
    },
    [picker]
  );

  const drawBoundary = useCallback(
    (api: MapLibreApi, boundary: MapBoundary) => {
      const { map } = api;
      const sourceId = "vs-property-boundary";
      const ring = Array.isArray(boundary) ? boundary : boundary?.ring;
      const clear = () => {
        try {
          if (map.getLayer("vs-boundary-fill"))
            map.removeLayer("vs-boundary-fill");
          if (map.getLayer("vs-boundary-line"))
            map.removeLayer("vs-boundary-line");
          if (map.getSource(sourceId)) map.removeSource(sourceId);
        } catch {
          /* map already disposed */
        }
      };
      if (!ring || ring.length < 3) {
        clear();
        return;
      }
      const data = {
        type: "FeatureCollection" as const,
        features: [
          {
            type: "Feature" as const,
            properties: {},
            geometry: { type: "Polygon" as const, coordinates: [ring] },
          },
        ],
      };
      try {
        const source = map.getSource(sourceId) as GeoJSONSource | undefined;
        if (source) {
          source.setData(data as never);
          return;
        }
        map.addSource(sourceId, { type: "geojson", data: data as never });
        map.addLayer({
          id: "vs-boundary-fill",
          type: "fill",
          source: sourceId,
          paint: { "fill-color": "#226f87", "fill-opacity": 0.14 },
        });
        map.addLayer({
          id: "vs-boundary-line",
          type: "line",
          source: sourceId,
          paint: { "line-color": "#226f87", "line-width": 2.5 },
        });
      } catch {
        /* style not ready yet — retried by the boundary effect */
      }
    },
    []
  );

  const handleReady = useCallback(
    (api: MapLibreApi) => {
      apiRef.current = api;
      setProvider(api.provider);
      setReady(true);

      const map = api.map;
      const bounds = initialBounds ?? SANTOO_FALLBACK_BBOX;
      if (!center) {
        map.fitBounds(
          [
            [bounds.minLng, bounds.minLat],
            [bounds.maxLng, bounds.maxLat],
          ],
          {
            padding: { top: 42, right: 42, bottom: 42, left: 42 },
            maxZoom: Math.max(zoom, 12),
            duration: 0,
          }
        );
      }

      if (picker) {
        map.on("click", (event) => {
          const position = { lat: event.lngLat.lat, lng: event.lngLat.lng };
          drawPickedMarker(api, position);
          onPickRef.current?.(position);
        });
        drawPickedMarker(api, pickedRef.current);
      }

      const emitBounds = () => {
        onBoundsChangeRef.current?.(getBounds(map));
      };
      map.on("moveend", emitBounds);
      map.on("zoomend", () => {
        drawPins(api, pinsRef.current);
        emitBounds();
      });

      drawPins(api, pinsRef.current);
      drawBoundary(api, boundaryRef.current);
      emitBounds();
    },
    [
      center,
      drawPickedMarker,
      drawPins,
      drawBoundary,
      initialBounds,
      picker,
      zoom,
    ]
  );

  useEffect(() => {
    if (!ready || !apiRef.current || picker) return;
    drawPins(apiRef.current, pins ?? []);
  }, [pins, ready, picker, drawPins]);

  const pickedLat = picked?.lat ?? null;
  const pickedLng = picked?.lng ?? null;

  useEffect(() => {
    if (!ready || !apiRef.current || !picker) return;
    const position =
      pickedLat == null || pickedLng == null
        ? null
        : { lat: pickedLat, lng: pickedLng };
    drawPickedMarker(apiRef.current, position);
    if (position) {
      apiRef.current.map.easeTo({
        center: [position.lng, position.lat],
        zoom: Math.max(14, apiRef.current.map.getZoom()),
        duration: 350,
      });
    }
  }, [pickedLat, pickedLng, picker, ready, drawPickedMarker]);

  // reverse-geocoded address for the picked position (debounced, cancellable)
  useEffect(() => {
    if (!picker || pickedLat == null || pickedLng == null) {
      setPickedAddress(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      reverseGeocodeFa(pickedLat, pickedLng, controller.signal)
        .then((label) => {
          if (!controller.signal.aborted) setPickedAddress(label);
        })
        .catch(() => undefined);
    }, 600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [picker, pickedLat, pickedLng]);

  // approximate boundary overlay reacts to prop changes
  useEffect(() => {
    if (!ready || !apiRef.current) return;
    drawBoundary(apiRef.current, boundary);
  }, [ready, boundary, drawBoundary]);

  useEffect(() => {
    if (!ready || !apiRef.current || center) return;
    const bounds = initialBounds ?? SANTOO_FALLBACK_BBOX;
    apiRef.current.map.fitBounds(
      [
        [bounds.minLng, bounds.minLat],
        [bounds.maxLng, bounds.maxLat],
      ],
      {
        padding: { top: 42, right: 42, bottom: 42, left: 42 },
        maxZoom: Math.max(zoom, 12),
        duration: 250,
      }
    );
  }, [ready, initialBounds, center, zoom]);

  const focusLat = focus?.lat ?? null;
  const focusLng = focus?.lng ?? null;
  const focusZoom = focus?.zoom ?? 14;

  useEffect(() => {
    const map = apiRef.current?.map;
    if (!ready || !map || focusLat == null || focusLng == null) return;
    map.flyTo({ center: [focusLng, focusLat], zoom: focusZoom, duration: 650 });
  }, [ready, focusLat, focusLng, focusZoom]);

  useEffect(() => {
    if (!ready || !apiRef.current) return;
    for (const entry of markerEntriesRef.current) {
      if (entry.id)
        entry.element.classList.toggle("selected", entry.id === selectedId);
    }
    if (!selectedId) {
      selectedOverlayRef.current?.remove();
      selectedOverlayRef.current = null;
      popupRef.current?.remove();
      popupRef.current = null;
      return;
    }
    const pin = (pins ?? []).find((item) => item.id === selectedId);
    if (!pin) {
      selectedOverlayRef.current?.remove();
      selectedOverlayRef.current = null;
      popupRef.current?.remove();
      popupRef.current = null;
      return;
    }
    const markerVisible = markerEntriesRef.current.some(
      (entry) => entry.id === selectedId
    );
    selectedOverlayRef.current?.remove();
    selectedOverlayRef.current = null;
    if (!markerVisible) {
      const selectedStyle = TYPE_STYLE[pin.ptype ?? ""] ?? DEFAULT_STYLE;
      const element = makeMarkerElement(
        pin.price?.trim() || selectedStyle.label,
        selectedStyle.color,
        "vs-map-pin selected"
      );
      selectedOverlayRef.current = new apiRef.current.lib.Marker({
        element,
        anchor: "bottom",
        offset: [0, -4],
      })
        .setLngLat([pin.lng, pin.lat])
        .addTo(apiRef.current.map);
    }
    const map = apiRef.current.map;
    const bounds = map.getBounds();
    if (
      pin.lng < bounds.getWest() ||
      pin.lng > bounds.getEast() ||
      pin.lat < bounds.getSouth() ||
      pin.lat > bounds.getNorth()
    ) {
      map.easeTo({ center: [pin.lng, pin.lat], duration: 450 });
    }

    const style = TYPE_STYLE[pin.ptype ?? ""] ?? DEFAULT_STYLE;
    popupRef.current?.remove();
    popupRef.current = new apiRef.current.lib.Popup({
      closeButton: true,
      closeOnClick: true,
      maxWidth: "270px",
      offset: 15,
    })
      .setLngLat([pin.lng, pin.lat])
      .setDOMContent(makePopupContent(pin, style.color))
      .addTo(map);
  }, [selectedId, pins, ready]);

  // Bias + viewport for the geocoder are read at QUERY time — value props
  // would force a re-render on every map movement.
  const getBias = useCallback(() => {
    const map = apiRef.current?.map;
    if (!map) return null;
    const center = map.getCenter();
    return {
      lat: center.lat,
      lng: center.lng,
      zoom: Math.round(map.getZoom()),
    };
  }, []);

  const getBbox = useCallback(() => {
    const map = apiRef.current?.map;
    if (!map) return null;
    const bounds = getBounds(map);
    return `${bounds.minLng},${bounds.minLat},${bounds.maxLng},${bounds.maxLat}`;
  }, []);

  const handleSearchPick = useCallback((hit: GeocodeHit) => {
    const map = apiRef.current?.map;
    if (!map) return;
    map.flyTo({
      center: [hit.lng, hit.lat],
      zoom: Math.max(14, map.getZoom()),
      duration: 650,
    });
  }, []);

  // Picker-mode search: bias/viewport read from the live map at query time;
  // picking a search result flows through the same onPick contract as a click.
  const getPickerBias = useCallback(() => {
    const map = apiRef.current?.map;
    if (!map) return null;
    const center = map.getCenter();
    return {
      lat: center.lat,
      lng: center.lng,
      zoom: Math.round(map.getZoom()),
    };
  }, []);

  const getPickerBbox = useCallback(() => {
    const map = apiRef.current?.map;
    if (!map) return null;
    const bounds = getBounds(map);
    return `${bounds.minLng},${bounds.minLat},${bounds.maxLng},${bounds.maxLat}`;
  }, []);

  const handlePickerSearchPick = useCallback((hit: GeocodeHit) => {
    onPickRef.current?.({ lat: hit.lat, lng: hit.lng });
  }, []);

  const searchHere = () => {
    const map = apiRef.current?.map;
    if (!map) return;
    const bounds = getBounds(map);
    onSearchAreaRef.current?.(bounds);
    onBoundsChangeRef.current?.(bounds);
  };

  const locateMe = () => {
    const map = apiRef.current?.map;
    if (!map || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) =>
        map.easeTo({
          center: [position.coords.longitude, position.coords.latitude],
          zoom: 15,
          duration: 600,
        }),
      () => undefined,
      { timeout: 5000, maximumAge: 30000 }
    );
  };

  const backToProjectArea = () => {
    const map = apiRef.current?.map;
    if (!map) return;
    const bounds = initialBounds ?? SANTOO_FALLBACK_BBOX;
    map.fitBounds(
      [
        [bounds.minLng, bounds.minLat],
        [bounds.maxLng, bounds.maxLat],
      ],
      {
        padding: { top: 42, right: 42, bottom: 42, left: 42 },
        maxZoom: 14,
        duration: 450,
      }
    );
  };

  const applyPickedPosition = useCallback(
    (position: { lat: number; lng: number }) => {
      const api = apiRef.current;
      if (!api) return;
      drawPickedMarker(api, position);
      api.map.easeTo({
        center: [position.lng, position.lat],
        zoom: Math.max(14, api.map.getZoom()),
        duration: 350,
      });
      onPickRef.current?.(position);
    },
    [drawPickedMarker]
  );

  const pickRegion = (region: {
    name: string;
    lat: number | null;
    lng: number | null;
    geoStatus: string;
  }) => {
    if (region.lat == null || region.lng == null) {
      setRegionOpen(false);
      setRegionQ("");
      return;
    }
    apiRef.current?.map.flyTo({
      center: [region.lng, region.lat],
      zoom: 14,
      duration: 650,
    });
    // in picker mode a selected region also seeds the draggable location marker
    if (picker) applyPickedPosition({ lat: region.lat, lng: region.lng });
    setRegionOpen(false);
    setRegionQ(region.name);
  };

  const pickPhotonHit = (hit: GeocodeHit) => {
    apiRef.current?.map.flyTo({
      center: [hit.lng, hit.lat],
      zoom: 14,
      duration: 650,
    });
    if (picker) applyPickedPosition({ lat: hit.lat, lng: hit.lng });
    setRegionOpen(false);
    setRegionQ(hit.label);
  };

  // optional worldwide/Persian address search (Photon proxy) — secondary to the
  // curated Region database; debounced, cancellable, empty-safe
  useEffect(() => {
    if (!enableRegionSearch || !regionOpen || regionQ.trim().length < 2) {
      setPhotonHits([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      geocodeSearchFa(regionQ, { signal: controller.signal, limit: 5 })
        .then((items) => {
          if (!controller.signal.aborted) setPhotonHits(items);
        })
        .catch(() => undefined);
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [regionQ, regionOpen, enableRegionSearch]);

  return (
    <div
      className="relative isolate overflow-hidden rounded-2xl border bg-muted"
      style={{ height, width: "100%" }}
      data-map-ready={ready}
      data-map-provider={provider ?? "loading"}
    >
      <MapLibreMap
        center={center}
        zoom={zoom}
        scrollZoom={false}
        onReady={handleReady}
        className="absolute inset-0"
        ariaLabel={
          picker ? "انتخاب موقعیت ملک روی نقشه" : "نقشه املاک ویلاسنتو"
        }
      />

      {!ready && (
        <div className="absolute inset-0 z-[20] grid place-items-center bg-muted">
          <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" /> در حال
            بارگذاری نقشه…
          </div>
        </div>
      )}

      <div className="absolute left-2 top-2 z-[500] flex flex-col gap-1.5">
        {showSearchArea && !picker && (
          <Button
            size="sm"
            variant="secondary"
            className="h-8 text-[11px] font-bold shadow-md"
            onClick={searchHere}
          >
            <Search className="h-3.5 w-3.5" /> جستجو در این محدوده
          </Button>
        )}
        <Button
          size="icon"
          variant="secondary"
          className="h-8 w-8 shadow-md"
          onClick={locateMe}
          aria-label="موقعیت من"
        >
          <Crosshair className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="secondary"
          className="h-9 w-9 shadow-md"
          onClick={() => apiRef.current?.map.zoomIn()}
          aria-label="بزرگ‌نمایی نقشه"
        >
          <Plus className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="secondary"
          className="h-9 w-9 shadow-md"
          onClick={() => apiRef.current?.map.zoomOut()}
          aria-label="کوچک‌نمایی نقشه"
        >
          <Minus className="h-4 w-4" />
        </Button>
        {!picker && (
          <Button
            size="icon"
            variant="secondary"
            className="h-8 w-8 shadow-md"
            onClick={backToProjectArea}
            aria-label="بازگشت به محدوده ویلاسنتو"
            title="بازگشت به محدوده جاده سنتو"
          >
            <LocateFixed className="h-4 w-4" />
          </Button>
        )}
      </div>

      {enableRegionSearch && (
        <div className="absolute right-2 top-2 z-[500] w-[min(16rem,calc(100%-5.5rem))] sm:w-64">
          <Input
            value={regionQ}
            onChange={(event) => {
              setRegionQ(event.target.value);
              setRegionOpen(true);
            }}
            onFocus={() => setRegionOpen(true)}
            onBlur={() => setTimeout(() => setRegionOpen(false), 180)}
            placeholder="جستجوی شهر یا منطقه…"
            className="h-9 bg-background/95 text-xs shadow-md"
            aria-label="جستجوی شهر یا منطقه روی نقشه"
          />
          {regionOpen && regionQ.trim().length >= 2 && (
            <div className="absolute inset-x-0 top-full z-[520] mt-1 max-h-56 overflow-y-auto rounded-xl border bg-popover shadow-lg">
              {regionFetching && (
                <div className="px-3 py-2 text-[11px] text-muted-foreground">
                  در حال جستجو…
                </div>
              )}
              {!regionFetching && hits.length === 0 && (
                <div className="px-3 py-2 text-[11px] text-muted-foreground">
                  منطقه‌ای یافت نشد
                </div>
              )}
              {hits.map((region) => (
                <button
                  key={region.id}
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    pickRegion(region);
                  }}
                  className="w-full border-b px-3 py-2 text-right transition-colors last:border-0 hover:bg-muted"
                >
                  <span className="flex items-center gap-1.5 text-xs font-bold">
                    {region.name}
                    <span className="text-[10px] font-medium text-muted-foreground">
                      {region.typeLabel}
                    </span>
                  </span>
                  {region.path && (
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {region.path}
                    </span>
                  )}
                </button>
              ))}
              {photonHits.length > 0 && (
                <div className="border-b bg-muted/50 px-3 py-1 text-[10px] font-bold text-muted-foreground">
                  نتایج جستجوی نشانی
                </div>
              )}
              {photonHits.map((hit) => (
                <button
                  key={"geo:" + hit.lat.toFixed(6) + ":" + hit.lng.toFixed(6)}
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    pickPhotonHit(hit);
                  }}
                  className="w-full border-b px-3 py-2 text-right transition-colors last:border-0 hover:bg-muted"
                >
                  <span className="block truncate text-xs font-bold">
                    {hit.label}
                  </span>
                  <span
                    className="block text-[10px] text-muted-foreground"
                    dir="ltr"
                  >
                    {hit.lat.toFixed(5)}, {hit.lng.toFixed(5)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {picker && (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-[500] flex flex-col items-center gap-1">
          {pickedAddress && (
            <span
              className="max-w-full truncate rounded-full bg-black/70 px-3 py-1 text-[10px] font-bold text-white backdrop-blur"
              dir="rtl"
            >
              {pickedAddress}
            </span>
          )}
          <span className="rounded-lg bg-black/60 px-3 py-1.5 text-center text-[11px] text-white backdrop-blur">
            روی نقطهٔ موردنظر کلیک کنید یا نشانگر را بکشید
          </span>
        </div>
      )}

      {picker && onPickClear && pickedLat != null && pickedLng != null && (
        <Button
          size="sm"
          variant="secondary"
          className="absolute bottom-14 right-2 z-[500] h-8 text-[11px] font-bold shadow-md"
          onClick={() => {
            setPickedAddress(null);
            onPickClear();
          }}
        >
          <X className="h-3.5 w-3.5" /> حذف نشانگر
        </Button>
      )}

      <div className="pointer-events-none absolute bottom-2 left-2 z-[400] flex flex-col items-start gap-1">
        {ready && provider === "osm-raster" && (
          <span className="rounded-full bg-background/75 px-2 py-1 text-[9px] text-muted-foreground">
            نقشه در حالت جایگزین
          </span>
        )}
        {ready && boundary && (
          <span className="rounded-full bg-background/75 px-2 py-1 text-[9px] text-muted-foreground">
            مرز ملک تقریبی است؛ سند رسمی نیست
          </span>
        )}
      </div>
    </div>
  );
}
