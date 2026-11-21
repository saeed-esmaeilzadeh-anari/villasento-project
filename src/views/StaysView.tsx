"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { api, type StaysResponseT, type StayCardT, type Lookups, type RegionsTree, type RegionNodeT } from "@/lib/api";
import {
  parseStayQuery, stayQueryToPath, stayQueryToApiParams, activeFilterCount,
  STAY_DEFAULTS, nightsBetween, type StayQuery,
} from "@/lib/staySearch";
import { useRoute, navigate } from "@/lib/router";
import { StaysSearchBar } from "@/components/site/StaysSearchBar";
import { StayCard, StayCardSkeleton } from "@/components/site/StayCard";
import { MapView, SANTOO_FALLBACK_BBOX, type MapPin } from "@/components/site/MapView";
import { EmptyState } from "@/components/site/misc";
import { useSeo } from "@/lib/seo";
import { faNum, money, PROPERTY_TYPE_LABELS } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@/components/ui/pagination";
import { Search, SlidersHorizontal, Map as MapIcon, List, RotateCcw, ChevronDown, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 12;

const STAY_TYPE_KEYS = ["VILLA", "GARDEN_VILLA", "GARDEN", "HOUSE", "APARTMENT"] as const;

const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: "RELEVANCE", label: "مرتبط‌ترین" },
  { value: "PRICE_ASC", label: "ارزان‌ترین" },
  { value: "PRICE_DESC", label: "گران‌ترین" },
  { value: "RATING", label: "بالاترین امتیاز" },
  { value: "NEWEST", label: "جدیدترین" },
];

const RATING_OPTIONS = [4.5, 4, 3.5, 3] as const;

export function StaysView() {
  const route = useRoute();
  // URL is the single source of truth (hash params) — Jalali dates in, Gregorian out
  const query = useMemo(() => parseStayQuery(route.params), [route.params]);

  /** commit a patch to the shareable URL (push → back/forward steps through states) */
  const patch = useCallback(
    (p: Record<string, unknown>) => {
      const next = { ...query } as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(p)) {
        if (k === "regionName") continue; // display-only field, not part of the URL state
        // region is a non-nullable string: null/undefined means "clear destination"
        next[k] = k === "region" ? String(v ?? "") : v;
      }
      if (!("page" in p)) next.page = 1; // any filter/option change resets pagination
      navigate(stayQueryToPath(next as unknown as StayQuery));
    },
    [query]
  );

  /** viewport memory writes replace the URL entry (no history spam while panning) */
  const patchReplace = useCallback(
    (p: Partial<StayQuery>) => {
      const next: StayQuery = { ...query, ...p };
      navigate(stayQueryToPath(next), { replace: true, keepScroll: true });
    },
    [query]
  );

  // ── lookups (amenities) + region tree (destination name + map focus) ──
  const { data: lookups } = useQuery({
    queryKey: ["lookups"],
    queryFn: () => api.get<Lookups>("/api/lookups"),
    staleTime: 10 * 60 * 1000,
  });
  const { data: regionsData } = useQuery({
    queryKey: ["regions-tree"],
    queryFn: () => api.get<RegionsTree>("/api/regions"),
    staleTime: 10 * 60 * 1000,
  });
  const flatRegions = useMemo(() => {
    const flat: RegionNodeT[] = [];
    const walk = (nodes: RegionNodeT[]) => nodes.forEach((n) => { flat.push(n); walk(n.children); });
    walk(regionsData?.tree ?? []);
    return flat;
  }, [regionsData]);
  const regionName = useMemo(() => {
    if (!query.region) return "";
    const hit = flatRegions.find((r) => r.nameEn === query.region || r.id === query.region);
    return hit?.name ?? query.region;
  }, [flatRegions, query.region]);
  const focusRegion = useMemo(
    () => flatRegions.find((r) => (r.nameEn === query.region || r.id === query.region) && r.lat != null && r.lng != null),
    [flatRegions, query.region]
  );
  const mapFocusTarget = useMemo(
    () => (focusRegion ? { lat: focusRegion.lat!, lng: focusRegion.lng!, zoom: 13 } : null),
    [focusRegion]
  );

  // ── results (dates leave as Gregorian ISO; server returns real availability) ──
  const apiQs = useMemo(() => stayQueryToApiParams(query, { pageSize: PAGE_SIZE }), [query]);
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["stays", apiQs],
    queryFn: () => api.get<StaysResponseT>(`/api/stays${apiQs}`),
    placeholderData: keepPreviousData,
  });

  // ── SEO: dynamic filtered view → kept out of the index (like /search);
  // canonical points at the clean /stays URL; city/region landing pages carry rankings ──
  useSeo({
    title: "جستجوی اقامتگاه | ویلاسنتو",
    description: "جستجوی ویلا، باغ‌ویلا و اقامتگاه در جاده سنتو، رضویه، ناظریه و چهارفصل با فیلتر تاریخ (تقویم شمسی)، تعداد مهمان، قیمت هر شب و امکانات؛ با نمایش موقعیت روی نقشه.",
    path: "/stays",
    noIndex: true,
  });

  // ── card ↔ marker sync ──
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null); // set from marker click
  const mapSelectedId = hoverId ?? pinnedId;

  const itemsById = useMemo(() => {
    const m = new Map<string, StayCardT>();
    (data?.items ?? []).forEach((p) => m.set(p.id, p));
    return m;
  }, [data]);

  const priceLabelFor = (p: StayCardT): string =>
    p.stay ? `${money(p.stay.totalAmount)} تومان` : p.nightlyPrice ? `${money(p.nightlyPrice)} / شب` : "استعلام قیمت";

  const pins: MapPin[] = useMemo(
    () =>
      (data?.pins ?? [])
        .filter((p) => p.lat != null && p.lng != null)
        .map((p) => {
          const d = itemsById.get(p.id);
          return {
            id: p.id,
            lat: p.lat!,
            lng: p.lng!,
            title: d?.title,
            image: d?.image,
            price: d ? priceLabelFor(d) : undefined,
            ptype: d?.type,
          };
        }),
    [data, itemsById]
  );

  /** marker click → highlight the matching card and scroll it into the list */
  const handleMarkerSelect = useCallback((id: string) => {
    setPinnedId(id);
    const el = document.querySelector(`[data-stay-card="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);

  // clear transient selection when the result set identity changes
  // (render-time adjustment — avoids setState-in-effect cascades)
  const [prevQs, setPrevQs] = useState(apiQs);
  if (prevQs !== apiQs) {
    setPrevQs(apiQs);
    setPinnedId(null);
    setHoverId(null);
  }

  // ── map viewport memory (map mode): persist center+zoom into the URL ──
  const viewportTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleViewportChange = useCallback(
    (b: { minLat: number; maxLat: number; minLng: number; maxLng: number; zoom?: number }) => {
      if (query.mode !== "map" || b.zoom == null) return;
      const lat = Number((((b.minLat + b.maxLat) / 2) as number).toFixed(5));
      const lng = Number((((b.minLng + b.maxLng) / 2) as number).toFixed(5));
      const zoom = b.zoom;
      const changed =
        query.mapLat == null || query.mapLng == null || query.mapZoom == null ||
        Math.abs(query.mapLat - lat) > 0.00001 ||
        Math.abs(query.mapLng - lng) > 0.00001 ||
        query.mapZoom !== zoom;
      if (!changed) return;
      if (viewportTimer.current) clearTimeout(viewportTimer.current);
      viewportTimer.current = setTimeout(() => {
        patchReplace({ mapLat: lat, mapLng: lng, mapZoom: zoom });
      }, 700);
    },
    [query.mode, query.mapLat, query.mapLng, query.mapZoom, patchReplace]
  );

  // ── "search this area" bounds (explicit apply via the map button) ──
  const handleApplyBounds = useCallback(
    (b: { minLat: number; maxLat: number; minLng: number; maxLng: number }) => {
      patch({
        bbox: `${b.minLat.toFixed(5)},${b.maxLat.toFixed(5)},${b.minLng.toFixed(5)},${b.maxLng.toFixed(5)}`,
        mode: query.mode,
        page: 1,
      });
    },
    [patch, query.mode]
  );

  // flush any pending viewport write on unmount
  useEffect(() => () => {
    if (viewportTimer.current) clearTimeout(viewportTimer.current);
  }, []);

  const activeCount = activeFilterCount(query);
  const nights = query.checkIn && query.checkOut ? nightsBetween(query.checkIn, query.checkOut) : 0;

  const resetFilters = () => {
    // keeps destination, dates, guests, mode — clears everything else
    navigate(stayQueryToPath({
      ...STAY_DEFAULTS,
      region: query.region,
      checkIn: query.checkIn,
      checkOut: query.checkOut,
      guests: query.guests,
      mode: query.mode,
      q: query.q,
    }));
  };

  const listBody = useMemo(() => {
    if (error) {
      return (
        <EmptyState
          icon={<AlertTriangle className="h-12 w-12" />}
          title="خطا در جستجو"
          desc="در دریافت نتایج مشکلی پیش آمد. اتصال خود را بررسی کنید و دوباره تلاش کنید."
          action={<Button variant="outline" onClick={() => refetch()}><RotateCcw className="h-4 w-4" /> تلاش مجدد</Button>}
        />
      );
    }
    if (isLoading) {
      return (
        <div className="space-y-3">
          {[1, 2, 3, 4, 5, 6].map((i) => <StayCardSkeleton key={i} />)}
        </div>
      );
    }
    if ((data?.items.length ?? 0) === 0) {
      return (
        <EmptyState
          icon={<Search className="h-12 w-12" />}
          title="اقامتگاهی مطابق جستجوی شما پیدا نشد."
          desc="با این فیلترها و تاریخ‌ها اقامتگاهی خالی نبود. پیشنهاد می‌کنیم تاریخ‌ها را تغییر دهید، فیلترها را حذف کنید یا محدوده جستجو را بزرگ‌تر کنید."
          action={<Button variant="outline" onClick={resetFilters}><RotateCcw className="h-4 w-4" /> حذف فیلترها</Button>}
        />
      );
    }
    return (
      <>
        {activeCount > 0 && <ActiveChips query={query} regionName={regionName} onPatch={patch} onReset={resetFilters} lookups={lookups} />}
        <div className={cn("flex flex-col gap-3", isFetching && "opacity-70 transition-opacity")}>
          {data!.items.map((p) => (
            <StayCard
              key={p.id}
              p={p}
              selected={mapSelectedId === p.id}
              onHover={setHoverId}
            />
          ))}
        </div>
        {(data!.totalPages ?? 1) > 1 && (
          <div className="mt-6 flex justify-center">
            <Pagination>
              <PaginationContent>
                {data!.page > 1 && (
                  <PaginationItem>
                    <PaginationPrevious onClick={() => patch({ page: data!.page - 1 })} href="#" />
                  </PaginationItem>
                )}
                {Array.from({ length: Math.min(5, data!.totalPages) }, (_, i) => {
                  const start = Math.max(1, Math.min(data!.page - 2, data!.totalPages - 4));
                  const n = start + i;
                  if (n > data!.totalPages) return null;
                  return (
                    <PaginationItem key={n}>
                      <PaginationLink href="#" isActive={n === data!.page} onClick={(e) => { e.preventDefault(); patch({ page: n }); }}>
                        {faNum(n)}
                      </PaginationLink>
                    </PaginationItem>
                  );
                })}
                {data!.page < data!.totalPages && (
                  <PaginationItem>
                    <PaginationNext onClick={() => patch({ page: data!.page + 1 })} href="#" />
                  </PaginationItem>
                )}
              </PaginationContent>
            </Pagination>
          </div>
        )}
      </>
    );
  }, [data, error, isLoading, isFetching, activeCount, query, regionName, patch, lookups, mapSelectedId]);

  const isMap = query.mode === "map";

  return (
    <div className="min-h-0">
      {/* ── sticky search header (destination | dates | guests | search) ── */}
      <div className="sticky top-16 z-30 bg-background/95 backdrop-blur border-b">
        <div className="mx-auto max-w-[1500px] px-3 py-2.5">
          <StaysSearchBar
            regionName={regionName}
            checkIn={query.checkIn}
            checkOut={query.checkOut}
            guests={query.guests}
            onPatch={(p) => patch(p)}
          />
        </div>
      </div>

      {/* ── mobile mode toggle (below lg) ── */}
      <div className="lg:hidden mx-auto max-w-[1500px] px-3 pt-3 flex items-center gap-2">
        <div className="flex rounded-lg border overflow-hidden shrink-0">
          <button className={cn("px-3 py-2 flex items-center gap-1 text-xs font-bold", !isMap ? "bg-primary text-primary-foreground" : "bg-background")} onClick={() => patch({ mode: "list" })} aria-label="نمایش لیست" aria-pressed={!isMap}>
            <List className="h-4 w-4" /> لیست
          </button>
          <button className={cn("px-3 py-2 flex items-center gap-1 text-xs font-bold", isMap ? "bg-primary text-primary-foreground" : "bg-background")} onClick={() => patch({ mode: "map" })} aria-label="نمایش نقشه" aria-pressed={isMap}>
            <MapIcon className="h-4 w-4" /> نقشه
          </button>
        </div>
        {/* mobile filters: bottom sheet */}
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm" className="flex-1 font-bold">
              <SlidersHorizontal className="h-4 w-4" /> فیلترها
              {activeCount > 0 && ` (${faNum(activeCount)})`}
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="h-[85dvh] overflow-y-auto p-4">
            <SheetHeader className="pb-2">
              <SheetTitle className="text-sm">فیلترهای جستجو</SheetTitle>
            </SheetHeader>
            <FilterPanel query={query} onPatch={patch} onReset={resetFilters} lookups={lookups} />
          </SheetContent>
        </Sheet>
        <Select value={query.sort} onValueChange={(v) => patch({ sort: v as StayQuery["sort"] })}>
          <SelectTrigger size="sm" className="w-36 shrink-0" aria-label="مرتب‌سازی">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORT_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* ── desktop split view / mobile stacked content ── */}
      {/* Desktop: results list (left, own scroll) + full-height map (right, sticky) — always both.
          mode=list|map only switches the MOBILE layout. */}
      <div className="mx-auto max-w-[1500px] px-3 py-3 lg:flex lg:gap-4 lg:px-4">
        {/* results list pane */}
        <section
          className="min-w-0 w-full lg:w-[440px] xl:w-[480px] lg:shrink-0 lg:sticky lg:top-[124px] lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto lg:pe-1"
          aria-label="نتایج جستجوی اقامتگاه"
        >
          {/* list header: count + filters + sort (desktop) */}
          <div className="hidden lg:flex items-center justify-between gap-2 mb-3">
            <div>
              <h1 className="text-base font-black">اقامتگاه‌ها</h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                {data ? `${faNum(data.total)} اقامتگاه یافت شد${nights > 0 ? ` · ${faNum(nights)} شب` : ""}` : "در حال جستجو…"}
                {isFetching && !isLoading && <span className="mr-2 text-primary">به‌روزرسانی…</span>}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <FilterChipsDesktop query={query} onPatch={patch} onReset={resetFilters} lookups={lookups} activeCount={activeCount} />
              <Select value={query.sort} onValueChange={(v) => patch({ sort: v as StayQuery["sort"] })}>
                <SelectTrigger size="sm" className="w-36" aria-label="مرتب‌سازی">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORT_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {/* mobile count */}
          <p className="lg:hidden text-xs text-muted-foreground mb-2">
            {data ? `${faNum(data.total)} اقامتگاه یافت شد${nights > 0 ? ` · ${faNum(nights)} شب` : ""}` : "در حال جستجو…"}
            {isFetching && !isLoading && <span className="mr-2 text-primary">به‌روزرسانی…</span>}
          </p>

          {/* desktop: always the list */}
          <div className="hidden lg:block">{listBody}</div>

          {/* mobile: list OR map (mode toggle) */}
          <div className="lg:hidden">
            {isMap ? (
              <div className="space-y-3">
                <MapView
                  pins={pins}
                  height={430}
                  zoom={query.mapZoom ?? 12}
                  center={query.mapLat != null && query.mapLng != null ? [query.mapLat, query.mapLng] : undefined}
                  showSearchArea
                  onBoundsChange={handleViewportChange}
                  onSearchArea={handleApplyBounds}
                  onSelect={handleMarkerSelect}
                  selectedId={mapSelectedId}
                  initialBounds={regionsData?.bbox ?? SANTOO_FALLBACK_BBOX}
                  focus={mapFocusTarget}
                />
                <p className="text-[11px] text-muted-foreground">
                  {pins.length > 0 && `${faNum(pins.length)} اقامتگاه با موقعیت روی نقشه`}
                  {query.bbox ? " · نتایج به محدوده نقشه محدود شده" : " · برای محدودکردن، «جستجو در این محدوده» را بزنید"}
                </p>
                {(data?.items ?? []).length > 0 && (
                  <div className="flex flex-col gap-3">
                    {data!.items.filter((p) => p.lat != null).map((p) => (
                      <StayCard key={p.id} p={p} selected={mapSelectedId === p.id} onHover={setHoverId} />
                    ))}
                  </div>
                )}
              </div>
            ) : (
              listBody
            )}
          </div>
        </section>

        {/* right: full-height map (desktop only, stays while the list scrolls) */}
        <aside className="hidden lg:block flex-1 min-w-0" aria-label="نقشه اقامتگاه‌ها">
          <div className="sticky top-[124px] space-y-2">
            <MapView
              pins={pins}
              height="calc(100vh - 148px)"
              zoom={query.mapZoom ?? 12}
              center={query.mapLat != null && query.mapLng != null ? [query.mapLat, query.mapLng] : undefined}
              showSearchArea
              onBoundsChange={handleViewportChange}
              onSearchArea={handleApplyBounds}
              onSelect={handleMarkerSelect}
              selectedId={mapSelectedId}
              initialBounds={regionsData?.bbox ?? SANTOO_FALLBACK_BBOX}
              focus={mapFocusTarget}
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {pins.length > 0 && `${faNum(pins.length)} اقامتگاه با موقعیت روی نقشه · `}
                {query.bbox ? "نتایج به محدوده نقشه محدود شده است" : "برای محدودکردن نتایج، «جستجو در این محدوده» را بزنید"}
              </p>
              {query.bbox && (
                <Button size="sm" variant="ghost" onClick={() => patch({ bbox: null })}>
                  حذف محدوده
                </Button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

// ───────────────────────── filter chips (desktop popovers) ─────────────────────────

function FilterChipsDesktop({ query, onPatch, onReset, lookups, activeCount }: {
  query: StayQuery;
  onPatch: (p: Partial<StayQuery>) => void;
  onReset: () => void;
  lookups?: Lookups;
  activeCount: number;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <PriceFilterPopover query={query} onPatch={onPatch} />
      <TypesFilterPopover query={query} onPatch={onPatch} />
      <RoomsFilterPopover query={query} onPatch={onPatch} />
      <AmenitiesFilterPopover query={query} onPatch={onPatch} lookups={lookups} />
      <RatingFilterPopover query={query} onPatch={onPatch} />
      {activeCount > 0 && (
        <Button variant="ghost" size="sm" className="h-8 text-xs text-primary" onClick={onReset}>
          <RotateCcw className="h-3.5 w-3.5" /> حذف فیلترها
        </Button>
      )}
    </div>
  );
}

function FilterTrigger({ label, active, children }: { label: string; active?: boolean; children?: React.ReactNode }) {
  return (
    <PopoverTrigger asChild>
      <Button variant="outline" size="sm" className={cn("h-8 text-xs font-bold gap-1", active && "border-primary text-primary bg-primary/5")}>
        {label}
        {children}
        <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </Button>
    </PopoverTrigger>
  );
}

function PriceFilterPopover({ query, onPatch }: { query: StayQuery; onPatch: (p: Partial<StayQuery>) => void }) {
  // Radix unmounts the popover content on close, so the inputs re-initialize
  // from the (possibly URL-updated) props on every open — no sync effect needed
  const [min, setMin] = useState(query.minPrice?.toString() ?? "");
  const [max, setMax] = useState(query.maxPrice?.toString() ?? "");
  const active = query.minPrice != null || query.maxPrice != null;
  return (
    <Popover>
      <FilterTrigger label="قیمت هر شب" active={active}>
        {active && <span className="rounded-full bg-primary text-primary-foreground text-[10px] px-1.5">۱</span>}
      </FilterTrigger>
      <PopoverContent className="w-72 p-4" align="start" dir="rtl">
        <p className="text-xs text-muted-foreground mb-3">قیمت هر شب اقامت (تومان). اقامتگاه‌های بدون قیمت ثابت در نتایج قیمت‌دار نمایش داده نمی‌شوند.</p>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-[11px]">از</Label>
            <Input inputMode="numeric" dir="ltr" className="h-9 text-sm" value={min} onChange={(e) => setMin(e.target.value.replace(/[^\d]/g, ""))} placeholder="۰" aria-label="حداقل قیمت" />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px]">تا</Label>
            <Input inputMode="numeric" dir="ltr" className="h-9 text-sm" value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d]/g, ""))} placeholder="بی‌نهایت" aria-label="حداکثر قیمت" />
          </div>
        </div>
        <div className="flex gap-2 mt-3">
          <Button size="sm" className="flex-1 font-bold" onClick={() => onPatch({ minPrice: min ? Number(min) : null, maxPrice: max ? Number(max) : null })}>
            اعمال
          </Button>
          {active && (
            <Button size="sm" variant="ghost" onClick={() => onPatch({ minPrice: null, maxPrice: null })}>
              حذف
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function TypesFilterPopover({ query, onPatch }: { query: StayQuery; onPatch: (p: Partial<StayQuery>) => void }) {
  const toggle = (t: string) => {
    const next = query.types.includes(t) ? query.types.filter((x) => x !== t) : [...query.types, t];
    onPatch({ types: next });
  };
  return (
    <Popover>
      <FilterTrigger label="نوع اقامتگاه" active={query.types.length > 0}>
        {query.types.length > 0 && <span className="rounded-full bg-primary text-primary-foreground text-[10px] px-1.5">{faNum(query.types.length)}</span>}
      </FilterTrigger>
      <PopoverContent className="w-56 p-3" align="start" dir="rtl">
        {STAY_TYPE_KEYS.map((t) => (
          <label key={t} className="flex items-center gap-2 py-1.5 text-sm cursor-pointer">
            <Checkbox checked={query.types.includes(t)} onCheckedChange={() => toggle(t)} />
            {PROPERTY_TYPE_LABELS[t]}
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function RoomsFilterPopover({ query, onPatch }: { query: StayQuery; onPatch: (p: Partial<StayQuery>) => void }) {
  return (
    <Popover>
      <FilterTrigger label="اتاق و حمام" active={query.bedrooms != null || query.bathrooms != null} />
      <PopoverContent className="w-64 p-4" align="start" dir="rtl">
        <div className="space-y-1.5 mb-3">
          <Label className="text-[11px]">حداقل اتاق‌خواب</Label>
          <Select value={query.bedrooms?.toString() ?? "any"} onValueChange={(v) => onPatch({ bedrooms: v === "any" ? null : Number(v) })}>
            <SelectTrigger size="sm" aria-label="اتاق‌خواب"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">مهم نیست</SelectItem>
              {[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{faNum(n)}+</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-[11px]">حداقل حمام</Label>
          <Select value={query.bathrooms?.toString() ?? "any"} onValueChange={(v) => onPatch({ bathrooms: v === "any" ? null : Number(v) })}>
            <SelectTrigger size="sm" aria-label="حمام"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">مهم نیست</SelectItem>
              {[1, 2, 3, 4].map((n) => <SelectItem key={n} value={String(n)}>{faNum(n)}+</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function AmenitiesFilterPopover({ query, onPatch, lookups }: { query: StayQuery; onPatch: (p: Partial<StayQuery>) => void; lookups?: Lookups }) {
  const toggle = (key: string) => {
    const next = query.amenities.includes(key) ? query.amenities.filter((x) => x !== key) : [...query.amenities, key];
    onPatch({ amenities: next });
  };
  return (
    <Popover>
      <FilterTrigger label="امکانات" active={query.amenities.length > 0}>
        {query.amenities.length > 0 && <span className="rounded-full bg-primary text-primary-foreground text-[10px] px-1.5">{faNum(query.amenities.length)}</span>}
      </FilterTrigger>
      <PopoverContent className="w-64 p-3 max-h-72 overflow-y-auto" align="start" dir="rtl">
        {(lookups?.amenities ?? []).map((a) => (
          <label key={a.key} className="flex items-center gap-2 py-1.5 text-sm cursor-pointer">
            <Checkbox checked={query.amenities.includes(a.key)} onCheckedChange={() => toggle(a.key)} />
            {a.name}
          </label>
        ))}
        {!lookups && <p className="text-xs text-muted-foreground py-2">در حال بارگذاری امکانات…</p>}
      </PopoverContent>
    </Popover>
  );
}

function RatingFilterPopover({ query, onPatch }: { query: StayQuery; onPatch: (p: Partial<StayQuery>) => void }) {
  return (
    <Popover>
      <FilterTrigger label="امتیاز" active={query.rating != null} />
      <PopoverContent className="w-52 p-3" align="start" dir="rtl">
        {RATING_OPTIONS.map((r) => (
          <label key={r} className="flex items-center gap-2 py-1.5 text-sm cursor-pointer">
            <Checkbox checked={query.rating === r} onCheckedChange={() => onPatch({ rating: query.rating === r ? null : r })} />
            <span className="flex items-center gap-1">
              <span className="font-bold">{faNum(r.toString())}</span>
              <span className="text-xs text-muted-foreground">و بالاتر</span>
            </span>
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** Full filter panel (mobile bottom sheet) — same filters, stacked */
function FilterPanel({ query, onPatch, onReset, lookups }: {
  query: StayQuery;
  onPatch: (p: Partial<StayQuery>) => void;
  onReset: () => void;
  lookups?: Lookups;
}) {
  return (
    <div className="space-y-5 pb-4">
      <div className="space-y-2">
        <div className="text-xs font-black text-foreground">قیمت هر شب (تومان)</div>
        <div className="grid grid-cols-2 gap-2">
          <Input inputMode="numeric" dir="ltr" className="h-9 text-sm" value={query.minPrice?.toString() ?? ""} onChange={(e) => onPatch({ minPrice: e.target.value ? Number(e.target.value.replace(/[^\d]/g, "")) : null })} placeholder="از" aria-label="حداقل قیمت" />
          <Input inputMode="numeric" dir="ltr" className="h-9 text-sm" value={query.maxPrice?.toString() ?? ""} onChange={(e) => onPatch({ maxPrice: e.target.value ? Number(e.target.value.replace(/[^\d]/g, "")) : null })} placeholder="تا" aria-label="حداکثر قیمت" />
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-black">نوع اقامتگاه</div>
        <div className="flex flex-wrap gap-1.5">
          {STAY_TYPE_KEYS.map((t) => (
            <button key={t}
              onClick={() => onPatch({ types: query.types.includes(t) ? query.types.filter((x) => x !== t) : [...query.types, t] })}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
                query.types.includes(t) ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:border-primary/40")}
              aria-pressed={query.types.includes(t)}>
              {PROPERTY_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label className="text-[11px]">حداقل اتاق‌خواب</Label>
          <Select value={query.bedrooms?.toString() ?? "any"} onValueChange={(v) => onPatch({ bedrooms: v === "any" ? null : Number(v) })}>
            <SelectTrigger size="sm" aria-label="اتاق‌خواب"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">مهم نیست</SelectItem>
              {[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{faNum(n)}+</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-[11px]">حداقل حمام</Label>
          <Select value={query.bathrooms?.toString() ?? "any"} onValueChange={(v) => onPatch({ bathrooms: v === "any" ? null : Number(v) })}>
            <SelectTrigger size="sm" aria-label="حمام"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">مهم نیست</SelectItem>
              {[1, 2, 3, 4].map((n) => <SelectItem key={n} value={String(n)}>{faNum(n)}+</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-black">امکانات</div>
        <div className="grid grid-cols-2 gap-x-3">
          {(lookups?.amenities ?? []).map((a) => (
            <label key={a.key} className="flex items-center gap-2 py-1.5 text-[13px] cursor-pointer">
              <Checkbox checked={query.amenities.includes(a.key)} onCheckedChange={() => onPatch({ amenities: query.amenities.includes(a.key) ? query.amenities.filter((x) => x !== a.key) : [...query.amenities, a.key] })} />
              <span className="truncate">{a.name}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-black">امتیاز کاربران</div>
        <div className="flex flex-wrap gap-1.5">
          {RATING_OPTIONS.map((r) => (
            <button key={r}
              onClick={() => onPatch({ rating: query.rating === r ? null : r })}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
                query.rating === r ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:border-primary/40")}
              aria-pressed={query.rating === r}>
              {faNum(r.toString())}+ ★
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-2 pt-2 border-t">
        <Button variant="outline" className="flex-1 font-bold" onClick={onReset}>
          <RotateCcw className="h-4 w-4" /> حذف همه فیلترها
        </Button>
      </div>
    </div>
  );
}

/** Active filter chip (module-level — never create components during render) */
function FilterChip({ label, onX }: { label: string; onX: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-[11px] font-bold">
      {label}
      <button onClick={onX} aria-label={`حذف فیلتر ${label}`} className="text-muted-foreground hover:text-destructive">
        <RotateCcw className="h-3 w-3 rotate-45" />
      </button>
    </span>
  );
}

/** Active filter chips above the results (removable one by one) */
function ActiveChips({ query, regionName, onPatch, onReset, lookups }: {
  query: StayQuery;
  regionName: string;
  onPatch: (p: Partial<StayQuery>) => void;
  onReset: () => void;
  lookups?: Lookups;
}) {
  const amenityNames = new Map((lookups?.amenities ?? []).map((a) => [a.key, a.name]));
  return (
    <div className="flex flex-wrap items-center gap-1.5 mb-3">
      {query.q && <FilterChip label={`«${query.q}»`} onX={() => onPatch({ q: "" })} />}
      {regionName && <FilterChip label={`مقصد: ${regionName}`} onX={() => onPatch({ region: null } as unknown as Partial<StayQuery>)} />}
      {query.guests > 0 && <FilterChip label={`${faNum(query.guests)} مهمان`} onX={() => onPatch({ guests: 0 })} />}
      {(query.minPrice != null || query.maxPrice != null) && (
        <FilterChip
          label={`قیمت: ${query.minPrice ? money(query.minPrice) : "۰"} تا ${query.maxPrice ? money(query.maxPrice) : "بی‌نهایت"} تومان`}
          onX={() => onPatch({ minPrice: null, maxPrice: null })}
        />
      )}
      {query.types.map((t) => <FilterChip key={t} label={PROPERTY_TYPE_LABELS[t] ?? t} onX={() => onPatch({ types: query.types.filter((x) => x !== t) })} />)}
      {query.bedrooms != null && <FilterChip label={`${faNum(query.bedrooms)}+ خواب`} onX={() => onPatch({ bedrooms: null })} />}
      {query.bathrooms != null && <FilterChip label={`${faNum(query.bathrooms)}+ حمام`} onX={() => onPatch({ bathrooms: null })} />}
      {query.amenities.map((a) => <FilterChip key={a} label={amenityNames.get(a) ?? a} onX={() => onPatch({ amenities: query.amenities.filter((x) => x !== a) })} />)}
      {query.rating != null && <FilterChip label={`امتیاز ${faNum(query.rating.toString())}+`} onX={() => onPatch({ rating: null })} />}
      {query.bbox && <FilterChip label="محدوده نقشه" onX={() => onPatch({ bbox: null })} />}
      <button className="text-xs text-primary hover:underline mr-1" onClick={onReset}>حذف همه</button>
    </div>
  );
}
