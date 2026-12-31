"use client";

/**
 * Property boundary sketch editor (approximate, NOT a cadastral boundary).
 * Uses the shared MapLibre engine; no additional map or drawing dependency.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { GeoJSONSource, Map as MLMap } from "maplibre-gl";
import { Check, Info, Pencil, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MapLibreMap, type MapLibreApi } from "@/components/site/MapLibreMap";
import { faNum } from "@/lib/fa";
import {
  BOUNDARY_LIMITS,
  formatAreaFa,
  validateBoundaryPolygon,
  type LatLng,
} from "@/lib/geo/geojson";

const SRC = "vs-boundary-editor";
const FILL_LAYER = "vs-boundary-editor-fill";
const LINE_LAYER = "vs-boundary-editor-line";
const VERTEX_CLASS = "vs-boundary-vertex";
const MAX_UNDO_STEPS = 30;

type VertexEntry = { marker: any; el: HTMLDivElement; index: number };
type BoundaryHistoryEntry = { points: LatLng[]; appendOrder: boolean };

function samePoints(a: LatLng[], b: LatLng[]): boolean {
  return a.length === b.length && a.every((point, index) =>
    point.lat === b[index].lat && point.lng === b[index].lng
  );
}

function toClosedRing(points: LatLng[]): [number, number][] {
  if (points.length < 3) return [];
  const ring: [number, number][] = points.map((point) => [point.lng, point.lat]);
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

function validatePoints(points: LatLng[]) {
  if (points.length < 3) return null;
  return validateBoundaryPolygon({
    type: "Polygon",
    coordinates: [toClosedRing(points)],
  });
}

/**
 * When adding a vertex to an existing polygon, insert it after the screen-space
 * nearest edge instead of blindly appending it to the end of the ring.
 */
const MAX_EDGE_INSERT_DISTANCE_PX = 28;

function nearestInsertionIndex(map: MLMap, point: LatLng, vertices: LatLng[]): number | null {
  if (vertices.length < 3) return vertices.length;

  const p = map.project([point.lng, point.lat]);
  let bestDistanceSquared = Number.POSITIVE_INFINITY;
  let bestIndex: number | null = null;

  for (let index = 0; index < vertices.length; index += 1) {
    const a = map.project([vertices[index].lng, vertices[index].lat]);
    const next = vertices[(index + 1) % vertices.length];
    const b = map.project([next.lng, next.lat]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
    const closestX = a.x + t * dx;
    const closestY = a.y + t * dy;
    const distanceSquared = (p.x - closestX) ** 2 + (p.y - closestY) ** 2;

    if (distanceSquared < bestDistanceSquared) {
      bestDistanceSquared = distanceSquared;
      bestIndex = index + 1;
    }
  }

  return bestDistanceSquared <= MAX_EDGE_INSERT_DISTANCE_PX ** 2 ? bestIndex : null;
}

export function MapBoundaryEditor({
  value,
  onChange,
  center,
  height = 360,
}: {
  /** Current boundary points (open ring, without the duplicated closing point). */
  value: LatLng[] | null;
  onChange: (points: LatLng[] | null, areaM2: number | null) => void;
  /** [latitude, longitude], matching the rest of VillaSento's map API. */
  center?: [number, number];
  height?: number | string;
}) {
  const initialPoints = value ? value.map((point) => ({ ...point })) : [];
  const initialValidation = validatePoints(initialPoints);
  const initialDrawing = initialPoints.length < 3;

  const apiRef = useRef<MapLibreApi | null>(null);
  const pointsRef = useRef<LatLng[]>(initialPoints);
  const verticesRef = useRef<Map<number, VertexEntry>>(new Map());
  const historyRef = useRef<BoundaryHistoryEntry[]>([]);
  const onChangeRef = useRef(onChange);
  const drawingRef = useRef(initialDrawing);
  // Preserve click order for a new polygon; insert edits into the nearest edge.
  const appendOrderRef = useRef(initialDrawing);

  const [pointCount, setPointCount] = useState(initialPoints.length);
  const [historyCount, setHistoryCount] = useState(0);
  const [areaM2, setAreaM2] = useState<number | null>(
    initialValidation?.ok ? initialValidation.polygon.areaM2 : null,
  );
  const [validationError, setValidationError] = useState<string | null>(
    initialValidation && !initialValidation.ok ? initialValidation.error : null,
  );
  const [drawing, setDrawing] = useState(initialDrawing);
  const [ready, setReady] = useState(false);
  const [mapLoadTimedOut, setMapLoadTimedOut] = useState(false);

  // A failed style/provider chain used to leave this editor looking interactive
  // while its click handler had never been attached. Make the failure visible.
  useEffect(() => {
    if (ready) {
      setMapLoadTimedOut(false);
      return;
    }
    const timeoutId = window.setTimeout(() => setMapLoadTimedOut(true), 12000);
    return () => window.clearTimeout(timeoutId);
  }, [ready]);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const setDrawingMode = useCallback((next: boolean) => {
    drawingRef.current = next;
    setDrawing(next);
  }, []);

  const ensureBoundaryLayers = useCallback((map: MLMap) => {
    if (!map.isStyleLoaded()) return;
    if (!map.getSource(SRC)) {
      map.addSource(SRC, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] } as never,
      });
    }
    if (!map.getLayer(FILL_LAYER)) {
      map.addLayer({
        id: FILL_LAYER,
        type: "fill",
        source: SRC,
        paint: { "fill-color": "#ef4444", "fill-opacity": 0.1 },
      });
    }
    if (!map.getLayer(LINE_LAYER)) {
      map.addLayer({
        id: LINE_LAYER,
        type: "line",
        source: SRC,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#ef4444",
          "line-width": 3.5,
          "line-dasharray": [2, 1.5],
        },
      });
    }
  }, []);

  const syncSource = useCallback(() => {
    const map = apiRef.current?.map;
    if (!map || !map.isStyleLoaded()) return;
    try {
      ensureBoundaryLayers(map);
      const source = map.getSource(SRC) as GeoJSONSource | undefined;
      if (!source) return;

      const points = pointsRef.current;
      let data: unknown = { type: "FeatureCollection", features: [] };
      if (points.length >= 3) {
        data = {
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            properties: {},
            geometry: { type: "Polygon", coordinates: [toClosedRing(points)] },
          }],
        };
      } else if (points.length === 2) {
        data = {
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: points.map((point) => [point.lng, point.lat]),
            },
          }],
        };
      } else if (points.length === 1) {
        data = {
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [points[0].lng, points[0].lat] },
          }],
        };
      }
      source.setData(data as never);
    } catch {
      // A provider/style transition must not break the listing form.
    }
  }, [ensureBoundaryLayers]);

  const commit = useCallback(() => {
    const points = pointsRef.current;
    const validation = validatePoints(points);
    const area = validation?.ok ? Math.round(validation.polygon.areaM2) : null;

    setPointCount(points.length);
    setAreaM2(area);
    setValidationError(validation && !validation.ok ? validation.error : null);
    onChangeRef.current(points.length >= 3 ? points.map((point) => ({ ...point })) : null, area);
    syncSource();
  }, [syncSource]);

  const remember = useCallback(() => {
    historyRef.current.push({
      points: pointsRef.current.map((point) => ({ ...point })),
      appendOrder: appendOrderRef.current,
    });
    if (historyRef.current.length > MAX_UNDO_STEPS) historyRef.current.shift();
    setHistoryCount(historyRef.current.length);
  }, []);

  const makeVertexEl = useCallback((index: number): HTMLDivElement => {
    const el = document.createElement("div");
    el.className = VERTEX_CLASS;
    el.dataset.index = String(index);
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("aria-label", "گوشه " + faNum(index + 1) + " محدوده زمین");
    el.style.cssText = [
      "width:16px", "height:16px", "border-radius:9999px",
      "background:#ffffff", "border:3px solid #ef4444",
      "box-shadow:0 1px 5px rgba(0,0,0,.4)",
      "cursor:grab", "touch-action:none",
    ].join(";");
    el.title = "گوشه " + faNum(index + 1) + " — برای جابه‌جایی بکشید و برای حذف دوبار کلیک کنید";
    return el;
  }, []);

  const rebuildVertices = useCallback((api: MapLibreApi) => {
    for (const entry of verticesRef.current.values()) {
      try { entry.marker.remove(); } catch { /* map already disposed */ }
    }
    verticesRef.current.clear();

    pointsRef.current.forEach((point, index) => {
      const el = makeVertexEl(index);
      const marker = new api.lib.Marker({ element: el, draggable: true })
        .setLngLat([point.lng, point.lat])
        .addTo(api.map);

      marker.on("dragend", () => {
        remember();
        const position = marker.getLngLat();
        pointsRef.current[index] = { lat: position.lat, lng: position.lng };
        commit();
        rebuildVertices(api);
      });

      el.addEventListener("dblclick", (event) => {
        event.preventDefault();
        event.stopPropagation();
        remember();
        pointsRef.current.splice(index, 1);
        commit();
        rebuildVertices(api);
      });

      verticesRef.current.set(index, { marker, el, index });
    });
    syncSource();
  }, [commit, makeVertexEl, remember, syncSource]);

  const handleReady = useCallback((api: MapLibreApi) => {
    apiRef.current = api;
    setReady(true);
    const { map } = api;

    ensureBoundaryLayers(map);

    if (pointsRef.current.length > 0) {
      rebuildVertices(api);
      const points = pointsRef.current;
      const latitudes = points.map((point) => point.lat);
      const longitudes = points.map((point) => point.lng);
      map.fitBounds(
        [
          [Math.min(...longitudes), Math.min(...latitudes)],
          [Math.max(...longitudes), Math.max(...latitudes)],
        ],
        { padding: 72, maxZoom: 17, duration: 0 },
      );
    }

    // Recreate the property overlay after a provider style reload if one occurs.
    map.on("style.load", () => {
      ensureBoundaryLayers(map);
      syncSource();
    });

    map.on("click", (event) => {
      if (!drawingRef.current) return;
      if (pointsRef.current.length >= BOUNDARY_LIMITS.maxRingPositions - 1) return;

      const point = { lat: event.lngLat.lat, lng: event.lngLat.lng };
      const insertionIndex = appendOrderRef.current
        ? pointsRef.current.length
        : nearestInsertionIndex(map, point, pointsRef.current);

      if (insertionIndex == null) {
        setValidationError("برای افزودن گوشه، نزدیک یکی از ضلع‌های زمین کلیک کنید.");
        return;
      }

      remember();
      pointsRef.current.splice(insertionIndex, 0, point);
      commit();
      rebuildVertices(api);
    });

    syncSource();
  }, [commit, ensureBoundaryLayers, rebuildVertices, remember, syncSource]);

  // Keep the editor controlled when an existing listing/draft is hydrated after
  // the map has mounted. A null parent value means "no valid polygon yet" while
  // the first two vertices are being drawn, so it must not erase those points.
  useEffect(() => {
    const incoming = value ? value.map((point) => ({ ...point })) : [];
    if (!value && pointsRef.current.length < 3) return;
    if (samePoints(pointsRef.current, incoming)) return;

    pointsRef.current = incoming;
    appendOrderRef.current = incoming.length < 3;
    historyRef.current = [];
    setHistoryCount(0);
    setPointCount(incoming.length);
    const validation = validatePoints(incoming);
    setAreaM2(validation?.ok ? validation.polygon.areaM2 : null);
    setValidationError(validation && !validation.ok ? validation.error : null);
    setDrawingMode(incoming.length < 3);

    const api = apiRef.current;
    if (api) {
      rebuildVertices(api);
      syncSource();
    }
  }, [value, rebuildVertices, setDrawingMode, syncSource]);

  const finishDrawing = () => {
    if (pointsRef.current.length < 3) {
      setValidationError("برای تکمیل محدوده، حداقل سه گوشه لازم است.");
      return;
    }
    const validation = validatePoints(pointsRef.current);
    if (!validation?.ok) {
      setValidationError(validation?.error ?? "محدوده زمین معتبر نیست؛ گوشه‌ها را اصلاح کنید.");
      setDrawingMode(true);
      return;
    }
    setValidationError(null);
    appendOrderRef.current = false;
    setDrawingMode(false);
  };

  const startDrawing = () => {
    setValidationError(null);
    setDrawingMode(true);
  };

  const undoLastChange = () => {
    const previous = historyRef.current.pop();
    if (!previous) return;
    pointsRef.current = previous.points.map((point) => ({ ...point }));
    appendOrderRef.current = previous.appendOrder;
    setHistoryCount(historyRef.current.length);
    commit();
    const api = apiRef.current;
    if (api) rebuildVertices(api);
  };

  const clearAll = () => {
    if (pointsRef.current.length === 0) return;
    remember();
    pointsRef.current = [];
    appendOrderRef.current = true;
    commit();
    const api = apiRef.current;
    if (api) rebuildVertices(api);
    setDrawingMode(true);
  };

  return (
    <div
      className="relative isolate overflow-hidden rounded-2xl border bg-muted"
      style={{ height }}
      data-boundary-ready={ready}
      data-boundary-drawing={drawing}
    >
      <MapLibreMap
        onReady={handleReady}
        zoom={15}
        center={center}
        interactive={true}
        showControls={false}
        className="absolute inset-0"
        ariaLabel="ترسیم حدود تقریبی زمین روی نقشه"
      />

      {!ready && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute inset-x-3 top-1/2 z-[350] -translate-y-1/2 rounded-xl bg-background/95 px-4 py-3 text-center text-xs font-semibold text-foreground shadow-lg"
          dir="rtl"
        >
          {mapLoadTimedOut
            ? "نقشه بارگذاری نشد؛ اتصال اینترنت و دسترسی مرورگر به سرویس نقشه را بررسی کنید و صفحه را دوباره بارگذاری کنید."
            : "در حال آماده‌سازی نقشه برای ترسیم محدوده…"}
        </div>
      )}

      <div className="absolute left-2 top-2 z-[500] flex max-w-[calc(100%-3.5rem)] flex-wrap items-center gap-1.5" dir="rtl">
        {drawing ? (
          <Button
            size="sm"
            variant="default"
            className="h-8 text-[11px] font-bold shadow-md"
            onClick={finishDrawing}
            disabled={pointCount < 3}
          >
            <Check className="h-3.5 w-3.5" /> پایان ترسیم
          </Button>
        ) : (
          <Button
            size="sm"
            variant="default"
            className="h-8 text-[11px] font-bold shadow-md"
            onClick={startDrawing}
            disabled={pointCount >= BOUNDARY_LIMITS.maxRingPositions - 1}
          >
            <Pencil className="h-3.5 w-3.5" /> افزودن گوشه
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          className="h-8 text-[11px] font-bold shadow-md"
          onClick={undoLastChange}
          disabled={historyCount === 0}
        >
          <Undo2 className="h-3.5 w-3.5" /> بازگشت تغییر
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="h-8 text-[11px] font-bold shadow-md"
          onClick={clearAll}
          disabled={pointCount === 0}
        >
          <Trash2 className="h-3.5 w-3.5" /> پاک‌کردن مرز
        </Button>
      </div>

      <div className="pointer-events-none absolute bottom-2 right-2 z-[500] flex max-w-[calc(100%-1rem)] flex-col items-end gap-1.5" dir="rtl">
        {validationError && (
          <span role="alert" className="rounded-lg bg-red-950/90 px-3 py-1.5 text-[10px] font-semibold leading-5 text-white shadow-md">
            {validationError}
          </span>
        )}
        <div className="flex flex-wrap justify-end gap-1.5">
          <span className="rounded-full bg-black/75 px-3 py-1 text-[10px] font-bold text-white backdrop-blur">
            {faNum(pointCount)} گوشه
          </span>
          {areaM2 != null && (
            <span className="rounded-full bg-black/75 px-3 py-1 text-[10px] font-bold text-white backdrop-blur">
              مساحت تقریبی: {formatAreaFa(areaM2, faNum)}
            </span>
          )}
        </div>
        <span className="rounded-lg bg-black/70 px-3 py-1.5 text-center text-[10px] leading-5 text-white shadow-md backdrop-blur">
          {drawing
            ? "گوشه‌های زمین را به‌ترتیب انتخاب کنید؛ برای افزودن رأس جدید به مرز موجود، نزدیک ضلع موردنظر کلیک کنید."
            : "برای اصلاح، گوشه‌ها را جابه‌جا کنید؛ برای افزودن گوشه جدید، «افزودن گوشه» را بزنید."}
          {" "}این محدوده تقریبی است و سند رسمی محسوب نمی‌شود.
        </span>
      </div>

      <span className="pointer-events-none absolute bottom-2 left-2 z-[400] flex items-center gap-1 rounded-full bg-background/85 px-2 py-1 text-[9px] text-muted-foreground shadow-sm" dir="rtl">
        <Info className="h-3 w-3" /> اعتبارسنجی هندسه پیش از ذخیره انجام می‌شود
      </span>
    </div>
  );
}
