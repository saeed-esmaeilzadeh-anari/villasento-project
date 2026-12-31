"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { api, type Lookups, type SearchResponseT, type PropertyCardT, type RegionsTree, type RegionNodeT } from "@/lib/api";
import { PropertyCard } from "@/components/site/PropertyCard";
import { MapView, SANTOO_FALLBACK_BBOX, type MapPin } from "@/components/site/MapView";
import { RegionCombobox, type RegionOption } from "@/components/site/RegionCombobox";
import { useSeo } from "@/lib/seo";
import { faNum, TRANSACTION_TYPE_LABELS, PROPERTY_TYPE_LABELS, DOCUMENT_STATUS_LABELS, shortMoney } from "@/lib/fa";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Pagination, PaginationContent, PaginationItem } from "@/components/ui/pagination";
import { EmptyState, RowSkeleton, ErrorState } from "@/components/site/misc";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearch, useAuth } from "@/lib/store";
import { Search, SlidersHorizontal, Map as MapIcon, List, X, RotateCcw, BookmarkPlus, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 12;

type Filters = {
  tt: string[]; types: string[]; provinceId: string; cityId: string; areaId: string;
  regions: string[]; // Region scopes (Latin slugs) — real DB regions incl. descendants
  minPrice: number | null; maxPrice: number | null;
  minLand: number | null; maxLand: number | null;
  minBuild: number | null; maxBuild: number | null;
  bedrooms: number | null; amenities: string[]; doc: string;
  negotiable: boolean; featured: boolean; sort: string; q: string; page: number;
};

const EMPTY: Filters = {
  tt: [], types: [], provinceId: "", cityId: "", areaId: "", regions: [],
  minPrice: null, maxPrice: null, minLand: null, maxLand: null,
  minBuild: null, maxBuild: null, bedrooms: null, amenities: [], doc: "",
  negotiable: false, featured: false, sort: "NEWEST", q: "", page: 1,
};

const PRICE_MAX = 20_000_000_000; // 20 میلیارد

function parseUrlToFilters(sp: URLSearchParams): Filters {
  const f = { ...EMPTY };
  if (sp.get("tt")) f.tt = sp.get("tt")!.split(",").filter(Boolean);
  if (sp.get("types")) f.types = sp.get("types")!.split(",").filter(Boolean);
  if (sp.get("provinceId")) f.provinceId = sp.get("provinceId")!;
  if (sp.get("cityId")) f.cityId = sp.get("cityId")!;
  if (sp.get("areaId")) f.areaId = sp.get("areaId")!;
  if (sp.get("regions")) f.regions = sp.get("regions")!.split(",").filter(Boolean);
  if (sp.get("q")) f.q = sp.get("q")!;
  if (sp.get("doc")) f.doc = sp.get("doc")!;
  if (sp.get("sort")) f.sort = sp.get("sort")!;
  if (sp.get("page")) f.page = Math.max(1, Number(sp.get("page")) || 1);
  if (sp.get("minPrice")) f.minPrice = Number(sp.get("minPrice")) || null;
  if (sp.get("maxPrice")) f.maxPrice = Number(sp.get("maxPrice")) || null;
  if (sp.get("minLand")) f.minLand = Number(sp.get("minLand")) || null;
  if (sp.get("maxLand")) f.maxLand = Number(sp.get("maxLand")) || null;
  if (sp.get("minBuild")) f.minBuild = Number(sp.get("minBuild")) || null;
  if (sp.get("maxBuild")) f.maxBuild = Number(sp.get("maxBuild")) || null;
  if (sp.get("bedrooms")) f.bedrooms = Number(sp.get("bedrooms")) || null;
  if (sp.get("amenities")) f.amenities = sp.get("amenities")!.split(",").filter(Boolean);
  f.negotiable = sp.get("negotiable") === "1";
  f.featured = sp.get("featured") === "1";
  return f;
}

function filtersToQuery(f: Filters, bbox?: string): string {
  const sp = new URLSearchParams();
  if (f.tt.length) sp.set("tt", f.tt.join(","));
  if (f.types.length) sp.set("types", f.types.join(","));
  if (f.provinceId) sp.set("provinceId", f.provinceId);
  if (f.cityId) sp.set("cityId", f.cityId);
  if (f.areaId) sp.set("areaId", f.areaId);
  if (f.regions.length) sp.set("regions", f.regions.join(","));
  if (f.q) sp.set("q", f.q);
  if (f.doc) sp.set("doc", f.doc);
  if (f.sort && f.sort !== "NEWEST") sp.set("sort", f.sort);
  if (f.page > 1) sp.set("page", String(f.page));
  if (f.minPrice != null) sp.set("minPrice", String(f.minPrice));
  if (f.maxPrice != null) sp.set("maxPrice", String(f.maxPrice));
  if (f.minLand != null) sp.set("minLand", String(f.minLand));
  if (f.maxLand != null) sp.set("maxLand", String(f.maxLand));
  if (f.minBuild != null) sp.set("minBuild", String(f.minBuild));
  if (f.maxBuild != null) sp.set("maxBuild", String(f.maxBuild));
  if (f.bedrooms != null) sp.set("bedrooms", String(f.bedrooms));
  if (f.amenities.length) sp.set("amenities", f.amenities.join(","));
  if (f.negotiable) sp.set("negotiable", "1");
  if (f.featured) sp.set("featured", "1");
  if (bbox) sp.set("bbox", bbox);
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export function SearchView() {
  const draft = useSearch();
  const [filters, setFilters] = useState<Filters>(() => {
    const f = parseUrlToFilters(new URLSearchParams(window.location.hash.split("?")[1] ?? ""));
    // merge the homepage SearchBox draft (external store read — runs once)
    const d = useSearch.getState();
    if (d.tt) f.tt = [d.tt];
    if (d.provinceId) f.provinceId = d.provinceId;
    if (d.cityId) f.cityId = d.cityId;
    if (d.areaId) f.areaId = d.areaId;
    if (d.regionSlug) f.regions = [d.regionSlug];
    if (d.typeId) f.types = [d.typeId];
    if (d.q) f.q = d.q;
    return f;
  });
  const [view, setView] = useState<"list" | "map">("list");
  const [bbox, setBbox] = useState<string | undefined>(undefined);
  const [bboxActive, setBboxActive] = useState(false);
  const [pendingBbox, setPendingBbox] = useState<{ minLat: number; maxLat: number; minLng: number; maxLng: number } | null>(null);

  const patch = (p: Partial<Filters>) => setFilters((f) => ({ ...f, ...p, page: p.page ?? 1 }));

  // sync URL on filter change
  useEffect(() => {
    const q = filtersToQuery(filters, bboxActive ? bbox : undefined);
    const target = `#/search${q}`;
    if (window.location.hash !== target) {
      window.history.replaceState(null, "", window.location.pathname + target);
    }
  }, [filters, bbox, bboxActive]);

  // clear the consumed draft (external zustand store update — safe in effect)
  useEffect(() => { useSearch.getState().reset(); }, []);

  const { data: lookups, isError: lookupsError, refetch: refetchLookups } = useQuery({
    queryKey: ["lookups"],
    queryFn: () => api.get<Lookups>("/api/lookups"),
    staleTime: 10 * 60 * 1000,
  });

  // real region tree (filter + map focus)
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
  const selectedRegionOptions: RegionOption[] = filters.regions
    .map((slug) => flatRegions.find((r) => r.nameEn === slug || r.id === slug))
    .filter(Boolean)
    .map((r) => ({
      id: r!.id, name: r!.name, nameEn: r!.nameEn, typeLabel: r!.typeLabel, path: r!.path,
      lat: r!.lat, lng: r!.lng, geoStatus: r!.geoStatus,
    }));
  // primary map focus = first selected verified region (stable primitive deps)
  const focusRegion = selectedRegionOptions.find((r) => r.lat != null && r.lng != null);
  const focusLat: number | null = focusRegion?.lat ?? null;
  const focusLng: number | null = focusRegion?.lng ?? null;
  // memoized fly-to target — MapView re-flies only when lat/lng actually change
  const mapFocusTarget = useMemo(
    () => (focusLat != null && focusLng != null ? { lat: focusLat, lng: focusLng, zoom: 13 } : null),
    [focusLat, focusLng]
  );

  const queryString = useMemo(() => filtersToQuery(filters, bboxActive ? bbox : undefined), [filters, bbox, bboxActive]);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["search", queryString],
    queryFn: () => api.get<SearchResponseT>(`/api/properties${queryString}`),
    placeholderData: keepPreviousData,
  });

  // Search results pages are filtered/dynamic views → keep out of the index
  // (the SEO landing pages under /l/... and /city/... carry the rankings)
  useSeo({
    title: "جستجوی املاک | ویلاسنتو",
    description: "جستجو و فیلتر آگهی‌های فروش، رهن و اجاره باغ، ویلا، باغ‌ویلا و املاک مسکونی با فیلترهای قیمت، متراژ و امکانات.",
    path: "/search",
    noIndex: true,
  });

  const province = lookups?.provinces.find((p) => p.id === filters.provinceId);
  const city = province?.cities.find((c) => c.id === filters.cityId);
  // map pins: ALL matching results with real coordinates (stable identity per data change —
  // a fresh array per render would re-trigger the map effect on every unrelated re-render)
  const pinDetails = useMemo(
    () => new Map((data?.items ?? []).filter((p) => p.lat != null).map((p) => [p.id, p])),
    [data]
  );
  const pins: MapPin[] = useMemo(
    () =>
      (data?.pins ?? [])
        .filter((p) => p.lat != null && p.lng != null)
        .map((p) => {
          const d = pinDetails.get(p.id);
          return {
            id: p.id, lat: p.lat!, lng: p.lng!,
            title: d?.title, image: d?.image, price: d ? priceLabel(d) : undefined, ptype: d?.type,
          };
        }),
    [data]
  );

  const activeCount = useMemo(() => {
    let n = 0;
    if (filters.tt.length) n++;
    if (filters.types.length) n++;
    if (filters.provinceId || filters.cityId || filters.areaId) n++;
    if (filters.regions.length) n++;
    if (filters.minPrice != null || filters.maxPrice != null) n++;
    if (filters.minLand != null || filters.maxLand != null) n++;
    if (filters.minBuild != null || filters.maxBuild != null) n++;
    if (filters.bedrooms != null) n++;
    if (filters.amenities.length) n++;
    if (filters.doc) n++;
    if (filters.negotiable) n++;
    if (filters.featured) n++;
    if (filters.q) n++;
    return n;
  }, [filters]);

  // ── ذخیرهٔ جست‌وجو (شکارچی ملک) ──
  const { me, openAuth } = useAuth();
  const qc = useQueryClient();
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const saveSearch = useMutation({
    mutationFn: (name: string) => {
      const q: Record<string, string> = {};
      if (filters.tt.length) q.tt = filters.tt.join(",");
      if (filters.types.length) q.types = filters.types.join(",");
      if (filters.provinceId) q.provinceId = filters.provinceId;
      if (filters.cityId) q.cityId = filters.cityId;
      if (filters.areaId) q.areaId = filters.areaId;
      if (filters.regions.length) q.regions = filters.regions.join(",");
      if (filters.q) q.q = filters.q;
      if (filters.doc) q.doc = filters.doc;
      if (filters.minPrice != null) q.minPrice = String(filters.minPrice);
      if (filters.maxPrice != null) q.maxPrice = String(filters.maxPrice);
      if (filters.minLand != null) q.minLand = String(filters.minLand);
      if (filters.maxLand != null) q.maxLand = String(filters.maxLand);
      if (filters.minBuild != null) q.minBuild = String(filters.minBuild);
      if (filters.maxBuild != null) q.maxBuild = String(filters.maxBuild);
      if (filters.bedrooms != null) q.bedrooms = String(filters.bedrooms);
      if (filters.amenities.length) q.amenities = filters.amenities.join(",");
      if (filters.negotiable) q.negotiable = "1";
      if (filters.featured) q.featured = "1";
      return api.post("/api/me/saved-searches", { name, query: q });
    },
    onSuccess: () => {
      toast.success("جست‌وجو ذخیره شد؛ آگهی‌های تازهٔ هم‌خوان را دنبال کنید");
      setSaveOpen(false);
      qc.invalidateQueries({ queryKey: ["saved-searches"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const saveOpenCheck = () => {
    if (!me) {
      toast.info("برای ذخیرهٔ جست‌وجو ابتدا وارد حساب شوید");
      openAuth();
      return;
    }
    setSaveOpen(true);
  };

  return (
    <div className="vs-search-page mx-auto w-full max-w-7xl min-w-0 overflow-x-clip px-3 py-4 sm:px-4 sm:py-6">
      {/* header row */}
      <div className="mb-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-black">جستجوی املاک</h1>
          <p className="text-xs text-muted-foreground mt-1">
            {data
              ? `${faNum(data.total)} ملک یافت شد`
              : isError
                ? "دریافت نتایج ناموفق بود"
                : "در حال جستجو…"}
            {isFetching && !isLoading && <span className="mr-2 text-primary">در حال به‌روزرسانی…</span>}
          </p>
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          <Select value={filters.sort} onValueChange={(v) => patch({ sort: v })}>
            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="مرتب‌سازی">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="NEWEST">جدیدترین</SelectItem>
              <SelectItem value="PRICE_ASC">ارزان‌ترین</SelectItem>
              <SelectItem value="PRICE_DESC">گران‌ترین</SelectItem>
              <SelectItem value="MOST_VIEWED">پربازدیدترین</SelectItem>
            </SelectContent>
          </Select>
          {/* ذخیرهٔ جست‌وجو (شکارچی ملک) */}
          <Button variant="outline" size="sm" className="min-w-0 flex-1 sm:flex-none" onClick={() => saveOpenCheck()}>
            <BookmarkPlus className="h-4 w-4" />
            <span className="sm:hidden">ذخیره</span>
            <span className="hidden sm:inline">ذخیرهٔ جست‌وجو</span>
          </Button>
          {/* mobile filter */}
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm" className="lg:hidden">
                <SlidersHorizontal className="h-4 w-4" /> فیلترها {activeCount > 0 && `(${faNum(activeCount)})`}
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[min(92vw,22rem)] max-w-[92vw] overflow-y-auto p-4">
              <SheetTitle className="sr-only">فیلترهای جستجو</SheetTitle>
              <SheetDescription className="sr-only">نتایج را بر اساس نوع معامله، منطقه، قیمت، متراژ و امکانات محدود کنید.</SheetDescription>
              <FilterPanel filters={filters} patch={patch} reset={() => setFilters({ ...EMPTY })} lookups={lookups} lookupsError={lookupsError} onRetryLookups={() => void refetchLookups()} selectedRegionOptions={selectedRegionOptions} />
            </SheetContent>
          </Sheet>
          <div className="flex shrink-0 rounded-lg border overflow-hidden">
            <button className={cn("px-2.5 py-2 flex items-center gap-1 text-xs font-bold", view === "list" ? "bg-primary text-primary-foreground" : "bg-background")} onClick={() => setView("list")} aria-label="نمایش لیست">
              <List className="h-4 w-4" /> لیست
            </button>
            <button className={cn("px-2.5 py-2 flex items-center gap-1 text-xs font-bold", view === "map" ? "bg-primary text-primary-foreground" : "bg-background")} onClick={() => setView("map")} aria-label="نمایش نقشه">
              <MapIcon className="h-4 w-4" /> نقشه
            </button>
          </div>
        </div>
      </div>

      <div className="flex min-w-0 gap-4 lg:gap-5">
        {/* sidebar filters (desktop) */}
        <aside className="hidden lg:block w-72 shrink-0">
          <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-2xl border border-border/70 bg-card p-4 shadow-sm scrollbar-thin">

            <FilterPanel filters={filters} patch={patch} reset={() => setFilters({ ...EMPTY })} lookups={lookups} lookupsError={lookupsError} onRetryLookups={() => void refetchLookups()} selectedRegionOptions={selectedRegionOptions} />
          </div>
        </aside>

        {/* results */}
        <div className="min-w-0 flex-1">
          {isError && !data ? (
            <EmptyState
              icon={<Search className="h-12 w-12" />}
              title="آگهی‌ها بارگیری نشدند"
              desc="امکان دریافت آگهی‌ها در این لحظه وجود ندارد. دوباره تلاش کنید."
              action={<Button variant="outline" onClick={() => { void refetch(); }}>تلاش دوباره</Button>}
            />
          ) : view === "map" ? (
            <div className="space-y-3">
              {/* map-scoped quick filters (synced with the main search filters) */}
              <div className="flex flex-wrap items-center gap-1.5">
                {Object.entries(TRANSACTION_TYPE_LABELS).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => patch({ tt: filters.tt.includes(k) ? filters.tt.filter((x) => x !== k) : [...filters.tt, k] })}
                    className={cn("rounded-full border px-3 py-1 text-xs font-bold transition-colors", filters.tt.includes(k) ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:border-primary/40")}
                    aria-pressed={filters.tt.includes(k)}
                  >
                    {label}
                  </button>
                ))}
                <span className="w-px h-5 bg-border mx-1" aria-hidden />
                {Object.entries(PROPERTY_TYPE_LABELS).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => patch({ types: filters.types.includes(k) ? filters.types.filter((x) => x !== k) : [...filters.types, k] })}
                    className={cn("rounded-full border px-3 py-1 text-xs font-bold transition-colors", filters.types.includes(k) ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:border-primary/40")}
                    aria-pressed={filters.types.includes(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <MapView
                pins={pins}
                height="clamp(340px, 62svh, 560px)"
                zoom={8}
                showSearchArea
                onBoundsChange={(b) =>
                  setPendingBbox((prev) =>
                    prev &&
                    prev.minLat === b.minLat && prev.maxLat === b.maxLat &&
                    prev.minLng === b.minLng && prev.maxLng === b.maxLng
                      ? prev
                      : b
                  )
                }
                initialBounds={regionsData?.bbox ?? SANTOO_FALLBACK_BBOX}
                enableRegionSearch
                focus={mapFocusTarget}
              />
              <div className="flex flex-col items-stretch justify-between gap-2 sm:flex-row sm:items-center">
                <p className="text-xs text-muted-foreground">
                  {pins.length > 0 && `${faNum(pins.length)} آگهی با موقعیت روی نقشه · `}
                  {pendingBbox ? "محدوده جدید آماده اعمال است" : "نقشه را جابه‌جا کنید و «جستجو در این محدوده» را بزنید"}
                </p>
                <div className="flex flex-wrap gap-2 sm:justify-end">
                  {bboxActive && (
                    <Button size="sm" variant="ghost" onClick={() => { setBboxActive(false); setBbox(undefined); }}>
                      حذف محدوده
                    </Button>
                  )}
                  <Button size="sm" disabled={!pendingBbox} onClick={() => { if (pendingBbox) { setBbox(`${pendingBbox.minLat},${pendingBbox.maxLat},${pendingBbox.minLng},${pendingBbox.maxLng}`); setBboxActive(true); } }}>
                    جستجو در این محدوده
                  </Button>
                </div>
              </div>
              {/* under the map: result cards of current page */}
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {(data?.items ?? []).filter((p) => p.lat != null).map((p) => <PropertyCard key={p.id} p={p} />)}
              </div>
            </div>
          ) : isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((i) => <RowSkeleton key={i} />)}
            </div>
          ) : (data?.items.length ?? 0) === 0 ? (
            <EmptyState
              icon={<Search className="h-12 w-12" />}
              title="نتیجه‌ای یافت نشد"
              desc="با این فیلترها ملکی پیدا نشد. فیلترها را تغییر دهید یا حذف کنید."
              action={
                <Button variant="outline" onClick={() => setFilters({ ...EMPTY })}>
                  <RotateCcw className="h-4 w-4" /> حذف همه فیلترها
                </Button>
              }
            />
          ) : (
            <>
              {activeCount > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mb-3">
                  {filters.tt.map((t) => <Chip key={t} label={TRANSACTION_TYPE_LABELS[t]} onX={() => patch({ tt: filters.tt.filter((x) => x !== t) })} />)}
                  {filters.types.map((t) => <Chip key={t} label={PROPERTY_TYPE_LABELS[t] ?? t} onX={() => patch({ types: filters.types.filter((x) => x !== t) })} />)}
                  {filters.q && <Chip label={`«${filters.q}»`} onX={() => patch({ q: "" })} />}
                  {selectedRegionOptions.map((r) => <Chip key={r.id} label={`منطقه: ${r.name}`} onX={() => patch({ regions: filters.regions.filter((x) => x !== r.nameEn && x !== r.id) })} />)}
                  {filters.doc && <Chip label={DOCUMENT_STATUS_LABELS[filters.doc] ?? filters.doc} onX={() => patch({ doc: "" })} />}
                  {filters.bedrooms != null && <Chip label={`${faNum(filters.bedrooms)}+ خواب`} onX={() => patch({ bedrooms: null })} />}
                  {(filters.minPrice != null || filters.maxPrice != null) && (
                    <Chip label={`قیمت: ${filters.minPrice ? shortMoney(filters.minPrice) : "۰"} تا ${filters.maxPrice ? shortMoney(filters.maxPrice) : "بی‌نهایت"}`} onX={() => patch({ minPrice: null, maxPrice: null })} />
                  )}
                  {bboxActive && <Chip label="محدوده نقشه" onX={() => { setBboxActive(false); setBbox(undefined); }} />}
                  <button className="text-xs text-primary hover:underline mr-1" onClick={() => setFilters({ ...EMPTY })}>حذف همه</button>
                </div>
              )}
              <div className={cn("grid gap-4 sm:grid-cols-2 xl:grid-cols-3", isFetching && "opacity-70 transition-opacity")}>
                {data!.items.map((p) => <PropertyCard key={p.id} p={p} />)}
              </div>
              {(data!.totalPages ?? 1) > 1 && (
                <div className="mt-8 flex justify-center">
                  <Pagination dir="rtl">
                    <PaginationContent>
                      {data!.page > 1 && (
                        <PaginationItem>
                          <button
                            type="button"
                            onClick={() => patch({ page: data!.page - 1 })}
                            aria-label="صفحهٔ قبل"
                            className="inline-flex h-9 items-center gap-1 rounded-md border bg-background px-3 text-sm font-bold transition-colors hover:bg-muted"
                          >
                            <ChevronRight className="h-4 w-4" aria-hidden="true" /> قبلی
                          </button>
                        </PaginationItem>
                      )}
                      {Array.from({ length: Math.min(5, data!.totalPages) }, (_, i) => {
                        const start = Math.max(1, Math.min(data!.page - 2, data!.totalPages - 4));
                        const n = start + i;
                        if (n > data!.totalPages) return null;
                        return (
                          <PaginationItem key={n}>
                            <button
                              type="button"
                              onClick={() => patch({ page: n })}
                              aria-label={`صفحهٔ ${faNum(n)}`}
                              aria-current={n === data!.page ? "page" : undefined}
                              className={cn(
                                "inline-flex h-9 w-9 items-center justify-center rounded-md border text-sm font-bold transition-colors",
                                n === data!.page ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
                              )}
                            >
                              {faNum(n)}
                            </button>
                          </PaginationItem>
                        );
                      })}
                      {data!.page < data!.totalPages && (
                        <PaginationItem>
                          <button
                            type="button"
                            onClick={() => patch({ page: data!.page + 1 })}
                            aria-label="صفحهٔ بعد"
                            className="inline-flex h-9 items-center gap-1 rounded-md border bg-background px-3 text-sm font-bold transition-colors hover:bg-muted"
                          >
                            بعدی <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </PaginationItem>
                      )}
                    </PaginationContent>
                  </Pagination>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle>ذخیرهٔ این جست‌وجو</DialogTitle>
            <DialogDescription>
              به‌محض انتشار آگهی تازهٔ هم‌خوان، از طریق اعلان سایت و ربات مطلع می‌شوید.
            </DialogDescription>
          </DialogHeader>
          <Input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="مثلاً: ویلا زیر ۵ میلیارد رضویه" />
          <Button disabled={saveSearch.isPending || !saveName.trim()} onClick={() => saveSearch.mutate(saveName.trim())}>
            {saveSearch.isPending && <Loader2 className="ml-1 h-4 w-4 animate-spin" />} ذخیره
          </Button>
        </DialogContent>
      </Dialog>
    </div>

  );
}

function priceLabel(p: PropertyCardT): string {
  if (p.transactionType === "SALE" && p.salePrice) return shortMoney(p.salePrice);
  if (p.transactionType === "RAHN" && p.rahnAmount) return `رهن ${shortMoney(p.rahnAmount)}`;
  if (p.rentAmount) return shortMoney(p.rentAmount);
  return "توافقی";
}

function Chip({ label, onX }: { label: string; onX: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary text-xs px-2.5 py-1">
      {label}
      <button onClick={onX} aria-label={`حذف فیلتر ${label}`} className="rounded-full p-2 -m-1.5 transition-colors hover:bg-primary/20">
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </span>
  );
}

function FilterPanel({ filters, patch, reset, lookups, lookupsError, onRetryLookups, selectedRegionOptions }: {
  filters: Filters;
  patch: (p: Partial<Filters>) => void;
  reset: () => void;
  lookups?: Lookups;
  lookupsError?: boolean;
  onRetryLookups?: () => void;
  selectedRegionOptions: RegionOption[];
}) {
  const province = lookups?.provinces.find((p) => p.id === filters.provinceId);
  const city = province?.cities.find((c) => c.id === filters.cityId);

  // keyword draft: instant typing, debounced commit — one API request per pause,
  // not per keystroke (H9 audit fix)
  const [qDraft, setQDraft] = useState(filters.q);
  useEffect(() => { setQDraft(filters.q); }, [filters.q]);
  useEffect(() => {
    if (qDraft === filters.q) return;
    const t = setTimeout(() => patch({ q: qDraft }), 350);
    return () => clearTimeout(t);
  }, [qDraft, filters.q, patch]);

  // price slider draft: thumb moves instantly, the query commits on release
  // (Radix onValueCommit) — not per step (H9 audit fix)
  const [priceDraft, setPriceDraft] = useState<[number, number] | null>(null);
  const [minShow, maxShow] = priceDraft ?? [filters.minPrice ?? 0, filters.maxPrice ?? PRICE_MAX];

  return (
    <div className="space-y-5 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-black">فیلترها</h2>
        <Button variant="ghost" size="sm" onClick={reset} className="text-xs text-primary">
          <RotateCcw className="h-3.5 w-3.5" /> حذف همه
        </Button>
      </div>

      {lookupsError && !lookups && (
        <ErrorState compact title="فهرست فیلترها بارگیری نشد" desc="استان، شهر و امکانات در دسترس نیستند. دوباره تلاش کنید." onRetry={onRetryLookups} />
      )}

      {/* keyword */}
      <div className="space-y-1.5">
        <Label htmlFor="flt-q">جستجو</Label>
        <div className="relative">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input id="flt-q" className="pr-9" placeholder="عنوان، توضیحات، کد آگهی…" value={qDraft} onChange={(e) => setQDraft(e.target.value)} />
        </div>
      </div>

      {/* transaction type */}
      <div className="space-y-2">
        <Label id="flt-tt-label">نوع معامله</Label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="flt-tt-label">
          {Object.entries(TRANSACTION_TYPE_LABELS).map(([k, label]) => (
            <button
              key={k}
              onClick={() => patch({ tt: filters.tt.includes(k) ? filters.tt.filter((x) => x !== k) : [...filters.tt, k] })}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-bold transition-colors", filters.tt.includes(k) ? "bg-primary text-primary-foreground border-primary" : "hover:border-primary/40")}
              aria-pressed={filters.tt.includes(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* property type */}
      <div className="space-y-2">
        <Label id="flt-types-label">نوع ملک</Label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="flt-types-label">
          {Object.entries(PROPERTY_TYPE_LABELS).map(([k, label]) => (
            <button
              key={k}
              onClick={() => patch({ types: filters.types.includes(k) ? filters.types.filter((x) => x !== k) : [...filters.types, k] })}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-bold transition-colors", filters.types.includes(k) ? "bg-primary text-primary-foreground border-primary" : "hover:border-primary/40")}
              aria-pressed={filters.types.includes(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* location — Region system (جاده سنتو و روستاها) first, legacy city/area second */}
      <div className="space-y-1.5">
        <Label>منطقه (جاده سنتو، رضویه، روستاها…)</Label>
        <RegionCombobox
          value={null}
          onChange={(r) => {
            if (!r) return;
            const key = r.nameEn;
            if (!filters.regions.includes(key)) patch({ regions: [...filters.regions, key] });
          }}
          placeholder="جستجوی منطقه… (مثلاً سنتو، قلعه سیاه)"
          triggerSize="sm"
        />
        {selectedRegionOptions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {selectedRegionOptions.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary text-[11px] px-2 py-1 font-bold">
                {r.name}
                <button onClick={() => patch({ regions: filters.regions.filter((x) => x !== r.nameEn && x !== r.id) })} aria-label={`حذف منطقه ${r.name}`} className="rounded-full p-2 -m-1.5 transition-colors hover:bg-primary/20">
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="flt-province">استان</Label>
        <Select value={filters.provinceId || "all"} onValueChange={(v) => patch({ provinceId: v === "all" ? "" : v, cityId: "", areaId: "" })}>
          <SelectTrigger id="flt-province" size="sm"><SelectValue placeholder="همه استان‌ها" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">همه استان‌ها</SelectItem>
            {lookups?.provinces.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="flt-city">شهر</Label>
        <Select value={filters.cityId || "all"} onValueChange={(v) => patch({ cityId: v === "all" ? "" : v, areaId: "" })} disabled={!filters.provinceId}>
          <SelectTrigger id="flt-city" size="sm"><SelectValue placeholder={filters.provinceId ? "همه شهرها" : "ابتدا استان را انتخاب کنید"} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">همه شهرها</SelectItem>
            {province?.cities.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="flt-area">منطقه / محله</Label>
        <Select value={filters.areaId || "all"} onValueChange={(v) => patch({ areaId: v === "all" ? "" : v })} disabled={!filters.cityId}>
          <SelectTrigger id="flt-area" size="sm"><SelectValue placeholder={filters.cityId ? "همه مناطق" : "ابتدا شهر را انتخاب کنید"} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">همه مناطق</SelectItem>
            {city?.areas?.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* price */}
      <div className="space-y-2">
        <Label>محدوده قیمت (تومان)</Label>
        <Slider
          min={0} max={PRICE_MAX} step={100_000_000}
          value={[minShow, maxShow]}
          onValueChange={([min, max]) => setPriceDraft([min, max])}
          onValueCommit={() => {
            if (!priceDraft) return;
            const [min, max] = priceDraft;
            patch({ minPrice: min > 0 ? min : null, maxPrice: max < PRICE_MAX ? max : null });
            setPriceDraft(null);
          }}
          aria-label="محدوده قیمت"
        />
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>{minShow > 0 ? shortMoney(minShow) : "صفر"}</span>
          <span>{maxShow < PRICE_MAX ? shortMoney(maxShow) : "بی‌نهایت"}</span>
        </div>
      </div>

      {/* land area */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="flt-min-land">متراژ زمین از</Label>
          <Input id="flt-min-land" inputMode="numeric" dir="ltr" className="text-left" placeholder="مثلاً ۲۰۰" value={filters.minLand ?? ""} onChange={(e) => patch({ minLand: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="flt-max-land">متراژ زمین تا</Label>
          <Input id="flt-max-land" inputMode="numeric" dir="ltr" className="text-left" placeholder="بدون محدودیت" value={filters.maxLand ?? ""} onChange={(e) => patch({ maxLand: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} />
        </div>
      </div>

      {/* build area */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="flt-min-build">متراژ بنا از</Label>
          <Input id="flt-min-build" inputMode="numeric" dir="ltr" className="text-left" placeholder="مثلاً ۱۰۰" value={filters.minBuild ?? ""} onChange={(e) => patch({ minBuild: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="flt-max-build">متراژ بنا تا</Label>
          <Input id="flt-max-build" inputMode="numeric" dir="ltr" className="text-left" placeholder="بدون محدودیت" value={filters.maxBuild ?? ""} onChange={(e) => patch({ maxBuild: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} />
        </div>
      </div>

      {/* bedrooms */}
      <div className="space-y-1.5">
        <Label htmlFor="flt-bedrooms">حداقل اتاق خواب</Label>
        <Select value={filters.bedrooms?.toString() ?? "all"} onValueChange={(v) => patch({ bedrooms: v === "all" ? null : Number(v) })}>
          <SelectTrigger id="flt-bedrooms" size="sm"><SelectValue placeholder="بدون محدودیت" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">بدون محدودیت</SelectItem>
            {[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{faNum(n)}+ خواب</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* document */}
      <div className="space-y-1.5">
        <Label htmlFor="flt-doc">وضعیت سند</Label>
        <Select value={filters.doc || "all"} onValueChange={(v) => patch({ doc: v === "all" ? "" : v })}>
          <SelectTrigger id="flt-doc" size="sm"><SelectValue placeholder="همه" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">همه</SelectItem>
            {Object.entries(DOCUMENT_STATUS_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* amenities */}
      <div className="space-y-2">
        <Label id="flt-amenities-label">امکانات</Label>
        <div className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto scrollbar-thin" role="group" aria-labelledby="flt-amenities-label">
          {lookups?.amenities.map((a) => (
            <label key={a.key} className="flex items-center gap-1.5 text-xs cursor-pointer rounded-lg border p-2 hover:border-primary/40">
              <Checkbox
                checked={filters.amenities.includes(a.key)}
                onCheckedChange={(v) => patch({ amenities: v ? [...filters.amenities, a.key] : filters.amenities.filter((x) => x !== a.key) })}
                aria-label={a.name}
              />
              <span className="truncate">{a.name}</span>
            </label>
          ))}
        </div>
      </div>

      {/* switches */}
      <label className="flex items-center justify-between rounded-lg border p-3 cursor-pointer">
        <span className="text-xs font-bold">امکان توافق قیمت</span>
        <Checkbox checked={filters.negotiable} onCheckedChange={(v) => patch({ negotiable: !!v })} aria-label="امکان توافق" />
      </label>
      <label className="flex items-center justify-between rounded-lg border p-3 cursor-pointer">
        <span className="text-xs font-bold">فقط آگهی‌های ویژه</span>
        <Checkbox checked={filters.featured} onCheckedChange={(v) => patch({ featured: !!v })} aria-label="فقط ویژه" />
      </label>

    </div>
  );
}
