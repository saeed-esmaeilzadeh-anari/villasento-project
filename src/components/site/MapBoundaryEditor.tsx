"use client";

/**
 * Property boundary sketch editor (approximate, NOT a cadastral boundary).
 *
 * Built on the shared MapLibre engine — no external drawing dependency:
 * - click on the map appends a vertex (in order)
 * - vertices are draggable; double-click a vertex to delete it
 * - live geodesic area in m² and hectares
 * - the polygon is exposed as real GeoJSON and validated before persistence
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { GeoJSONSource } from "maplibre-gl";
import { Info, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MapLibreMap, type MapLibreApi } from "@/components/site/MapLibreMap";
import { faNum } from "@/lib/fa";
import {
  BOUNDARY_LIMITS,
  formatAreaFa,
  geodesicRingAreaM2,
  type LatLng,
} from "@/lib/geo/geojson";

const SRC = "vs-boundary-editor";
const VERTEX_CLASS = "vs-boundary-vertex";

type VertexEntry = { marker: any; el: HTMLDivElement; index: number };

export function MapBoundaryEditor({
  value,
  onChange,
  center,
  height = 320,
}: {
  /** current boundary points (open ring, without the duplicated closing point) */
  value: LatLng[] | null;
  onChange: (points: LatLng[] | null, areaM2: number | null) => void;
  center?: [number, number];
  height?: number | string;
}) {
  const apiRef = useRef<MapLibreApi | null>(null);
  const pointsRef = useRef<LatLng[]>(value ? [...value] : []);
  const verticesRef = useRef<Map<number, VertexEntry>>(new Map());
  const onChangeRef = useRef(onChange);
  const [pointCount, setPointCount] = useState(pointsRef.current.length);
  const [areaM2, setAreaM2] = useState<number | null>(
    value && value.length >= 3 ? geodesicRingAreaM2(value.map((p) => [p.lng, p.lat] as [number, number])) : null,
  );
  const [ready, setReady] = useState(false);
  const seededRef = useRef(false);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const syncSource = useCallback(() => {
    const { map } = apiRef.current ?? {};
    if (!map || !map.isStyleLoaded()) return;
    const source = map.getSource(SRC) as GeoJSONSource | undefined;
    if (!source) return;
    const pts = pointsRef.current;
    let data: unknown;
    if (pts.length >= 3) {
      const ring: [number, number][] = pts.map((p) => [p.lng, p.lat] as [number, number]);
      ring.push([ring[0][0], ring[0][1]]); // close for the polygon fill
      data = {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } }],
      };
    } else if (pts.length === 2) {
      data = {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.map((p) => [p.lng, p.lat]) } }],
      };
    } else {
      data = { type: "FeatureCollection", features: [] };
    }
    try { source.setData(data as never); } catch { /* noop */ }
  }, []);

  const commit = useCallback(() => {
    const pts = pointsRef.current;
    const area = pts.length >= 3 ? Math.round(geodesicRingAreaM2(pts.map((p) => [p.lng, p.lat] as [number, number]))) : null;
    setPointCount(pts.length);
    setAreaM2(area);
    onChangeRef.current(pts.length >= 3 ? pts : null, area);
    syncSource();
  }, [syncSource]);

  const makeVertexEl = useCallback((index: number): HTMLDivElement => {
    const el = document.createElement("div");
    el.className = VERTEX_CLASS;
    el.dataset.index = String(index);
    // inline handle styling keeps the editor self-contained (no global CSS dependency)
    el.style.cssText = [
      "width:14px", "height:14px", "border-radius:9999px",
      "background:#ffffff", "border:3px solid #226f87",
      "box-shadow:0 1px 4px rgba(0,0,0,.35)",
      "cursor:grab", "touch-action:none",
    ].join(";");
    el.title = "رأس مرز — با درگ جابه‌جا و با دوبار‌کلیک حذف می‌شود";
    return el;
  }, []);

  const rebuildVertices = useCallback((api: MapLibreApi) => {
    for (const entry of verticesRef.current.values()) {
      try { entry.marker.remove(); } catch { /* noop */ }
    }
    verticesRef.current.clear();
    const pts = pointsRef.current;
    pts.forEach((point, index) => {
      const el = makeVertexEl(index);
      const marker = new api.lib.Marker({ element: el, draggable: true })
        .setLngLat([point.lng, point.lat])
        .addTo(api.map);
      marker.on("dragend", () => {
        const pos = marker.getLngLat();
        pointsRef.current[index] = { lat: pos.lat, lng: pos.lng };
        commit();
      });
      el.addEventListener("dblclick", (event) => {
        event.preventDefault();
        event.stopPropagation();
        pointsRef.current.splice(index, 1);
        commit();
        rebuildVertices(api);
      });
      verticesRef.current.set(index, { marker, el, index });
    });
    syncSource();
  }, [commit, makeVertexEl, syncSource]);

  const handleReady = useCallback((api: MapLibreApi) => {
    apiRef.current = api;
    setReady(true);
    const { map } = api;

    map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } as never });
    map.addLayer({
      id: "vs-boundary-editor-fill",
      type: "fill",
      source: SRC,
      paint: { "fill-color": "#226f87", "fill-opacity": 0.14 },
    });
    map.addLayer({
      id: "vs-boundary-editor-line",
      type: "line",
      source: SRC,
      paint: { "line-color": "#226f87", "line-width": 2.5 },
    });

    // restore an existing boundary exactly once (edit flow)
    if (!seededRef.current && pointsRef.current.length > 0) {
      seededRef.current = true;
      rebuildVertices(api);
      const pts = pointsRef.current;
      const lats = pts.map((p) => p.lat);
      const lngs = pts.map((p) => p.lng);
      map.fitBounds(
        [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
        { padding: 60, maxZoom: 16, duration: 0 },
      );
    }

    map.on("click", (event) => {
      if (pointsRef.current.length >= BOUNDARY_LIMITS.maxRingPositions - 1) return;
      pointsRef.current.push({ lat: event.lngLat.lat, lng: event.lngLat.lng });
      commit();
      rebuildVertices(api);
    });

    syncSource();
  }, [commit, rebuildVertices, syncSource]);

  const undoLast = () => {
    const api = apiRef.current;
    if (!api) return;
    pointsRef.current.pop();
    commit();
    rebuildVertices(api);
  };

  const clearAll = () => {
    const api = apiRef.current;
    if (!api) return;
    pointsRef.current = [];
    for (const entry of verticesRef.current.values()) {
      try { entry.marker.remove(); } catch { /* noop */ }
    }
    verticesRef.current.clear();
    commit();
    try {
      if (api.map.getLayer("vs-boundary-editor-fill")) api.map.removeLayer("vs-boundary-editor-fill");
      if (api.map.getLayer("vs-boundary-editor-line")) api.map.removeLayer("vs-boundary-editor-line");
      if (api.map.getSource(SRC)) api.map.removeSource(SRC);
      api.map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } as never });
      api.map.addLayer({
        id: "vs-boundary-editor-fill",
        type: "fill",
        source: SRC,
        paint: { "fill-color": "#226f87", "fill-opacity": 0.14 },
      });
      api.map.addLayer({
        id: "vs-boundary-editor-line",
        type: "line",
        source: SRC,
        paint: { "line-color": "#226f87", "line-width": 2.5 },
      });
    } catch { /* noop */ }
  };

  return (
    <div
      className="relative overflow-hidden rounded-2xl border bg-muted isolate"
      style={{ height }}
      data-boundary-ready={ready}
    >
      <MapLibreMap
        onReady={handleReady}
        zoom={15}
        center={center}
        className="absolute inset-0"
        ariaLabel="ترسیم حدود تقریبی ملک روی نقشه"
      />
      <div className="absolute left-2 top-2 z-[500] flex items-center gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          className="h-8 text-[11px] font-bold shadow-md"
          onClick={undoLast}
          disabled={pointCount === 0}
        >
          <Undo2 className="h-3.5 w-3.5" /> حذف آخرین رأس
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
      <div className="pointer-events-none absolute bottom-2 right-2 z-[500] flex flex-col items-end gap-1">
        {areaM2 != null && (
          <span className="rounded-full bg-black/70 px-3 py-1 text-[11px] font-bold text-white backdrop-blur" dir="rtl">
            مساحت تقریبی: {formatAreaFa(areaM2, faNum)}
          </span>
        )}
        <span className="rounded-lg bg-black/60 px-3 py-1.5 text-center text-[10px] leading-4 text-white backdrop-blur" dir="rtl">
          برای رسم مرز، نقاط را به‌ترتیب روی نقشه کلیک کنید؛ رأس‌ها قابل درگ‌اند
          (دوبار‌کلیک = حذف رأس). این مرز «تقریبی» است و سند رسمی نیست.
        </span>
      </div>
      {pointCount >= BOUNDARY_LIMITS.maxRingPositions - 1 && (
        <span className="absolute right-2 top-2 z-[500] rounded-full bg-background/90 px-2 py-1 text-[10px] font-bold text-muted-foreground" dir="rtl">
          حداکثر {faNum(BOUNDARY_LIMITS.maxRingPositions - 1)} رأس
        </span>
      )}
      <span className="pointer-events-none absolute left-2 bottom-2 z-[400] flex items-center gap-1 rounded-full bg-background/75 px-2 py-1 text-[9px] text-muted-foreground" dir="rtl">
        <Info className="h-3 w-3" /> GeoJSON معتبر روی سرور اعتبارسنجی می‌شود
      </span>
    </div>
  );
}
