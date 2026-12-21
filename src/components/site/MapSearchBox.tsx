"use client";

/**
 * Debounced place/address search box for maps (RTL, mobile-first).
 *
 * Region database first, optional Photon street-level second (see
 * src/lib/maps/geocoding.ts). Bias and viewport are read from the parent map
 * at QUERY time via callbacks — value props would force a re-render on every
 * map movement. Every failure degrades to an empty dropdown; the map and the
 * surrounding page never depend on this box succeeding.
 */

import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { geocodeSearchFa, type GeocodeHit } from "@/lib/maps/geocoding";

const DEBOUNCE_MS = 300;

export function MapSearchBox({
  onSelect,
  getBias,
  getBbox,
  placeholder = "جستجوی شهر یا منطقه…",
  ariaLabel = "جستجوی شهر یا منطقه روی نقشه",
  className,
}: {
  onSelect?: (hit: GeocodeHit) => void;
  /** current map center, read at query time */
  getBias?: () => { lat: number; lng: number; zoom?: number } | null;
  /** current viewport "minLng,minLat,maxLng,maxLat", read at query time */
  getBbox?: () => string | null;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<GeocodeHit[]>([]);
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // latest callbacks without re-debouncing on parent re-renders
  const onSelectRef = useRef(onSelect);
  const getBiasRef = useRef(getBias);
  const getBboxRef = useRef(getBbox);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { getBiasRef.current = getBias; }, [getBias]);
  useEffect(() => { getBboxRef.current = getBbox; }, [getBbox]);

  const trimmed = value.trim();

  useEffect(() => {
    if (trimmed.length < 2) {
      setLoading(false);
      setHits([]);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    const timer = setTimeout(() => {
      const bias = getBiasRef.current?.() ?? null;
      const bbox = getBboxRef.current?.() ?? null;
      geocodeSearchFa(trimmed, {
        lat: bias?.lat ?? null,
        lng: bias?.lng ?? null,
        zoom: bias?.zoom,
        bbox: bbox ?? undefined,
        signal: controller.signal,
      })
        .then((items) => {
          if (controller.signal.aborted) return;
          setHits(items);
          setLoading(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setHits([]);
          setLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  const pick = (hit: GeocodeHit) => {
    setOpen(false);
    setValue(hit.label);
    onSelectRef.current?.(hit);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (hits[0]) pick(hits[0]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className={className}>
      <Input
        value={value}
        onChange={(event) => { setValue(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="h-9 bg-background/95 text-xs shadow-md"
        aria-label={ariaLabel}
      />
      {open && trimmed.length >= 2 && (
        <div className="absolute inset-x-0 top-full z-[520] mt-1 max-h-56 overflow-y-auto rounded-xl border bg-popover shadow-lg">
          {loading && <div className="px-3 py-2 text-[11px] text-muted-foreground">در حال جستجو…</div>}
          {!loading && hits.length === 0 && <div className="px-3 py-2 text-[11px] text-muted-foreground">نتیجه‌ای یافت نشد</div>}
          {hits.map((hit, index) => (
            <button
              key={hit.kind === "region" && hit.regionId ? hit.regionId : `photon-${index}-${hit.lat},${hit.lng}`}
              type="button"
              onMouseDown={(event) => { event.preventDefault(); pick(hit); }}
              className="w-full border-b px-3 py-2 text-right transition-colors last:border-0 hover:bg-muted"
            >
              <span className="flex items-center gap-1.5 text-xs font-bold">
                {hit.kind === "photon" && <MapPin className="h-3 w-3 shrink-0 text-muted-foreground" />}
                <span className="truncate">{hit.label}</span>
                {hit.kind === "region" && hit.typeLabel && (
                  <span className="shrink-0 text-[10px] font-medium text-muted-foreground">{hit.typeLabel}</span>
                )}
              </span>
              {hit.path && <span className="block truncate text-[10px] text-muted-foreground">{hit.path}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
