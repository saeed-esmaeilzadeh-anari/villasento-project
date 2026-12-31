"use client";

/**
 * نمای نتایج «اجاره روزانه ویلا» — بازطراحی کامل مطابق jajiga.com/s/cottage:
 * - نان‌مسیر «منو اصلی / اجاره روزانه ویلا / مقصد»
 * - تیتر ججیگا: «اجاره روزانه ویلا در … | N واحد از X تا Y تومان» (اعداد واقعی)
 * - ردیف چیپ‌ها: دکمه «N فیلتر» (پنل کناری) + چیپ‌های فیلتر + مرتب‌سازی
 * - چیپ‌های فعال با × (حذف تک‌تک) + «حذف همه»
 * - شبکه ۳ستونه کارت‌های عمودی ججیگا + دکمه «بیشتر» (بارگذاری تدریجی)
 * - نقشه تمام‌ارتفاع سمت چپ با مارکرهای قیمت، خوشه‌ها، زوم و دکمه «N اقامتگاه»
 * - «جستجوهای مرتبط» با تعداد واقعی مقصدها
 * - هدر چسبان (مقصد | تاریخ شمسی | نفرات) + تب لیست/نقشه موبایل — دست‌نخورده
 * همه اعداد از داده واقعی API می‌آیند؛ هیچ تخفیف/عددی جعل نمی‌شود.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useInfiniteQuery, keepPreviousData } from "@tanstack/react-query";
import { api, type StaySearchResponseT, type Lookups, type RegionsTree, type RegionNodeT } from "@/lib/api";
import { StaySearchHeader, type StayPlaceMeta } from "@/components/site/StaySearchHeader";
import { parseStayUrl, stayUrlFromState, buildStayApiQuery, type StayQueryState, type StayScope } from "@/lib/stayUrl";
import { StayFilters, StayFiltersPanelButton, activeFilterCount, STAY_FILTERS_EMPTY, type StayFilterState } from "@/components/site/StayFilters";
import { StayCardGrid, StayCardGridSkeleton } from "@/components/site/StayCard";
import { StayMap, type MapBBox, type StayMapPin, type CircleSelection } from "@/components/site/StayMap";
import { EmptyState, ErrorState } from "@/components/site/misc";
import { STAY_TYPES_FA } from "@/lib/stayConstants";
import { faNum, nightsBetween, faDate, money, shortMoney } from "@/lib/fa";
import {
  stayPriceRange, activeStayChips, buildRelatedSearches, POPULAR_AMENITY_KEYS,
  type StayActiveChip,
} from "@/lib/stayJajiga";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { List, Map as MapIcon, RotateCcw, Loader2, SearchX, Plus, X } from "lucide-react";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";

const SORTS = [
  { v: "NEWEST", label: "پیشنهاد ویلاسنتو" },
  { v: "PRICE_ASC", label: "ارزان‌ترین" },
  { v: "PRICE_DESC", label: "گران‌ترین" },
  { v: "RATING", label: "بالاترین امتیاز" },
  { v: "MOST_VIEWED", label: "پربازدیدترین" },
];

const ALL_PLACES = "همه مقاصد";

export function StayResultsView({
  place,
  scope,
  initialQuery,
}: {
  place: StayPlaceMeta;
  /** محدوده واقعی جستجو بر اساس مسیر (cityId یا region slug) */
  scope: { cityId?: string; region?: string };
  initialQuery: StayQueryState;
}) {
  const [state, setState] = useState<StayQueryState>(initialQuery);
  const [pendingBbox, setPendingBbox] = useState<MapBBox | null>(null);
  const [bboxActive, setBboxActive] = useState(false);
  const [circleSelection, setCircleSelection] = useState<CircleSelection | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  // popstate → بازگشت/رفت مرورگر state قبلی را بازیابی می‌کند
  useEffect(() => {
    const onPop = () => {
      const sp = new URLSearchParams(window.location.search);
      setState(parseStayUrl(sp));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /** اعمال تغییر state + نوشتن در URL با pushState (اشتراک‌گذاری/بازگشت) */
  const applyState = useCallback((next: StayQueryState | ((s: StayQueryState) => StayQueryState), opts?: { replace?: boolean; keepBbox?: boolean }) => {
    setState((prev) => {
      const s = typeof next === "function" ? next(prev) : next;
      const url = stayUrlFromState(s);
      const target = window.location.pathname + url;
      if (opts?.replace) window.history.replaceState(null, "", target);
      else if (window.location.pathname + window.location.search !== target) window.history.pushState(null, "", target);
      if (!opts?.keepBbox) { setBboxActive(false); setPendingBbox(null); setCircleSelection(null); }
      return s;
    });
  }, []);

  // page از URL فقط برای لینک‌های قدیمی معنا دارد؛ در کوئی صفحه با pageParam
  // کوئری بی‌نهایت کنترل می‌شود، پس در کوئی API همیشه ۱ است.
  const apiQuery = useMemo(
    () => buildStayApiQuery({ ...state, page: 1 }, bboxActive ? pendingBbox : null, scope, circleSelection),
    [state, bboxActive, pendingBbox, scope, circleSelection]
  );

  const fetchPage = useCallback((page: number) => {
    const raw = apiQuery.startsWith("?") ? apiQuery.slice(1) : apiQuery;
    const params = new URLSearchParams(raw);
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    return api.get<StaySearchResponseT>(`/api/stays${qs ? `?${qs}` : ""}`);
  }, [apiQuery]);

  // بارگذاری تدریجی «بیشتر» (سبک ججیگا) — هر تغییر فیلتر/تاریخ از صفحه ۱ از نو
  const { data, isLoading, isFetching, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["stays-search-jajiga", apiQuery],
    queryFn: ({ pageParam }) => fetchPage(pageParam as number),
    initialPageParam: Math.max(1, state.page || 1),
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

  const { data: lookups, isError: lookupsError, refetch: refetchLookups } = useQuery({
    queryKey: ["lookups"],
    queryFn: () => api.get<Lookups>("/api/lookups"),
    staleTime: 10 * 60 * 1000,
  });

  // درخت مقصدها برای «جستجوهای مرتبط» (همان کشِ هدر جستجو)
  const { data: regionsData } = useQuery({
    queryKey: ["regions-tree"],
    queryFn: () => api.get<RegionsTree>("/api/regions"),
    staleTime: 10 * 60 * 1000,
  });
  const flatRegions = useMemo(() => {
    const flat: RegionNodeT[] = [];
    const walk = (nodes: RegionNodeT[]) => nodes.forEach((n) => { flat.push(n); walk(n.children ?? []); });
    walk(regionsData?.tree ?? []);
    return flat;
  }, [regionsData]);

  const pages = data?.pages ?? [];
  const items = useMemo(() => pages.flatMap((pg) => pg.items), [pages]);
  const firstPage = pages[0];
  // ورود از دکمه «سایر اقامتگاه‌های این محدوده»: شعاع ۳ کیلومتر
  useEffect(() => {
    const [lat, lng] = (new URLSearchParams(window.location.search).get("near") ?? "").split(",").map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lng)) setCircleSelection({ center: [lng, lat], radiusMeters: 3000 });
  }, []);

  const total = firstPage?.total ?? 0;
  const nights = state.checkIn && state.checkOut ? nightsBetween(state.checkIn, state.checkOut) : 0;
  const priceRange = useMemo(() => stayPriceRange(items), [items]);

  const pins: StayMapPin[] = useMemo(
    () => (firstPage?.pins ?? []).map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, title: p.title, price: p.price, image: p.image, rating: p.ratingAvg, slug: p.slug, bedrooms: p.bedrooms, area: p.buildArea, capacity: p.capacity, reviewCount: p.reviewCount })),
    [firstPage]
  );

  // کارت ⇄ مارکر: انتخاب مارکر، کارت را در لیست پیدا و به آن اسکرول می‌کند
  useEffect(() => {
    if (!selectedId) return;
    const el = document.getElementById(`stay-card-${selectedId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [selectedId]);

  const amenityNames = useMemo(
    () => new Map((lookups?.amenities ?? []).map((a) => [a.key, a.name])),
    [lookups]
  );

  const activeFilters = activeFilterCount(state.filters);

  const patchFilters = (patch: Partial<StayFilterState>) =>
    applyState((s) => ({ ...s, filters: { ...s.filters, ...patch }, page: 1 }));

  const resetAll = () =>
    applyState((s) => ({ ...s, filters: { ...STAY_FILTERS_EMPTY }, checkIn: "", checkOut: "", adults: 0, children: 0, page: 1, sort: "NEWEST" }));

  const searchHere = (b: MapBBox) => { setCircleSelection(null); setPendingBbox(b); setBboxActive(true); };
  const searchCircle = (selection: CircleSelection | null) => {
    setCircleSelection(selection);
    if (selection) { setPendingBbox(null); setBboxActive(false); }
  };

  // ── چیپ‌های فعال (سبک ججیگا: هر چیپ با × حذف می‌شود) ──
  const datesLabel = state.checkIn
    ? state.checkOut
      ? `${faDate(state.checkIn, { withYear: false })} تا ${faDate(state.checkOut, { withYear: false })}`
      : faDate(state.checkIn, { withYear: false })
    : "";
  const chips: StayActiveChip[] = useMemo(
    () => activeStayChips({
      filters: state.filters,
      datesLabel: datesLabel || undefined,
      guestsTotal: state.adults + state.children,
      regionName: place.name !== ALL_PLACES ? place.name : null,
      amenityNames,
    }),
    [state.filters, datesLabel, state.adults, state.children, place.name, amenityNames]
  );

  const router = useRouter();
  const removeChip = (c: StayActiveChip) => {
    if (c.clearDestination) { router.push("/stay"); return; }
    applyState((s) => ({
      ...s,
      filters: c.patch ? { ...s.filters, ...c.patch } : s.filters,
      ...(c.clearDates ? { checkIn: "", checkOut: "" } : {}),
      ...(c.clearGuests ? { adults: 0, children: 0 } : {}),
      page: 1,
    }));
  };

  // ── جستجوهای مرتبط (فقط مقصدها/انواع/امکانات واقعی با تعداد واقعی) ──
  const related = useMemo(
    () => buildRelatedSearches({
      placeName: place.name !== ALL_PLACES ? place.name : null,
      regions: flatRegions,
      amenities: lookups?.amenities ?? [],
    }),
    [place.name, flatRegions, lookups]
  );

  // چیپ‌های سریع انواع + امکانات پرطرفدار (سبک ججیگا — کلیک = فعال/غیرفعال)
  const quickAmenities = useMemo(
    () => (lookups?.amenities ?? []).filter((a) => (POPULAR_AMENITY_KEYS as readonly string[]).includes(a.key)),
    [lookups]
  );
  const toggleIn = (list: string[], v: string) => list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const focusTarget = useMemo(() => {
    const first = pins.find((p) => p.id === selectedId) ?? pins[0];
    return first ? { lat: first.lat, lng: first.lng, zoom: 12 } : null;
  }, [pins, selectedId]);

  const mapElement = (
    <StayMap
      pins={pins}
      selectedId={hoverId ?? selectedId}
      onSelectPin={(id) => { if (id) { setSelectedId(id); setHoverId(null); } else setSelectedId(null); }}
      onHoverPin={(id) => setHoverId(id)}
      onSearchBounds={searchHere}
      onCircleSelect={searchCircle}
      circleSelection={circleSelection}
      focus={focusTarget}
      className="h-full w-full"
    />
  );

  const h1Base = place.name === ALL_PLACES ? "اجاره روزانه ویلا و باغ‌ویلا" : `اجاره روزانه ویلا و باغ‌ویلا در ${place.name}`;

  const cardsGrid = (
    <div className={cn("grid gap-3", state.mode !== "map" && "sm:grid-cols-2 xl:grid-cols-3")}>
      {items.map((p) => (
        <div key={p.id} id={`stay-card-${p.id}`}>
          <StayCardGrid
            p={p}
            onHover={(id) => setHoverId(id)}
            selected={hoverId === p.id || selectedId === p.id}
          />
        </div>
      ))}
      {isFetchingNextPage && Array.from({ length: 3 }).map((_, i) => <StayCardGridSkeleton key={`next-${i}`} />)}
      {isFetching && !isFetchingNextPage && !isLoading && (
        <div className="col-span-full flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> به‌روزرسانی نتایج…
        </div>
      )}
    </div>
  );

  const listBody = (() => {
    if (isLoading) {
      return (
        <div className={cn("grid gap-3", state.mode !== "map" && "sm:grid-cols-2 xl:grid-cols-3")}>
          {Array.from({ length: 6 }).map((_, i) => <StayCardGridSkeleton key={i} />)}
        </div>
      );
    }
    if (error) {
      return (
        <EmptyState
          icon={<SearchX className="h-8 w-8 text-destructive" />}
          title="خطا در دریافت نتایج"
          desc="ارتباط با سرور برقرار نشد؛ دوباره تلاش کنید."
          action={<button onClick={() => refetch()} className="rounded-xl bg-primary text-primary-foreground text-sm font-black px-5 py-2.5 inline-flex items-center gap-2"><RotateCcw className="h-4 w-4" /> تلاش مجدد</button>}
        />
      );
    }
    if (total === 0 || items.length === 0) {
      return (
        <EmptyState
          icon={<SearchX className="h-8 w-8 text-muted-foreground" />}
          title="اقامتگاهی مطابق جستجوی شما پیدا نشد."
          desc={
            nights > 0
              ? "ممکن است در این تاریخ‌ها همه اقامتگاه‌ها پر باشند. تاریخ‌های دیگر را امتحان کنید یا فیلترها را بازتر کنید."
              : "فیلترها را بازتر کنید یا محدوده دیگری را جستجو کنید."
          }
          action={
            <div className="flex flex-wrap gap-2 justify-center">
              {activeFilters > 0 && (
                <button onClick={() => patchFilters({ ...STAY_FILTERS_EMPTY })} className="rounded-xl border text-sm font-black px-4 py-2.5 hover:border-primary/40">حذف فیلترها</button>
              )}
              {nights > 0 && (
                <button onClick={() => applyState((s) => ({ ...s, checkIn: "", checkOut: "", page: 1 }))} className="rounded-xl bg-primary text-primary-foreground text-sm font-black px-4 py-2.5">جستجوی بدون تاریخ</button>
              )}
            </div>
          }
        />
      );
    }
    return (
      <>
        {cardsGrid}
        {/* دکمه «بیشتر» ججیگا */}
        {hasNextPage && (
          <div className="flex justify-center mt-6">
            <button
              type="button"
              onClick={() => fetchNextPage()}
              disabled={isFetchingNextPage}
              className="inline-flex items-center gap-2 rounded-xl bg-muted px-8 py-3 text-sm font-black text-foreground transition-colors hover:bg-muted/70 disabled:opacity-60"
            >
              {isFetchingNextPage
                ? <><Loader2 className="h-4 w-4 animate-spin" /> در حال بارگذاری…</>
                : <><Plus className="h-4 w-4" /> بیشتر</>}
            </button>
          </div>
        )}
      </>
    );
  })();

  return (
    <div className="vs-stay-results-page min-h-screen flex flex-col">
      <Header static />
      {/* ── هدر چسبان جاباما-سبک ── */}
      <div className="sticky top-0 z-40 bg-background/90 backdrop-blur border-b">
        <div className="mx-auto max-w-[1400px] px-3 md:px-6 py-3">
          <StaySearchHeader
            place={place}
            dates={{ checkIn: state.checkIn, checkOut: state.checkOut }}
            onDates={(d) => applyState((s) => ({ ...s, checkIn: d.checkIn, checkOut: d.checkOut, page: 1 }))}
            guests={{ adults: state.adults, children: state.children }}
            onGuests={(g) => applyState((s) => ({ ...s, adults: g.adults, children: g.children, page: 1 }))}
            onSearch={() => { if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" }); }}
            className="mx-auto"
          />
          {/* ── ردیف چیپ‌ها: «N فیلتر» + فیلترها + مرتب‌سازی ── */}
          <div className="flex items-center gap-2 mt-2.5 overflow-x-auto scrollbar-none">
            <StayFiltersPanelButton
              value={state.filters}
              onChange={patchFilters}
              amenities={lookups?.amenities ?? []}
              className="shrink-0"
            />
            <StayFilters
              value={state.filters}
              onChange={patchFilters}
              amenities={lookups?.amenities ?? []}
              className="shrink-0"
            />
            <div className="shrink-0">
              <Select value={state.sort} onValueChange={(v) => applyState((s) => ({ ...s, sort: v, page: 1 }))}>
                <SelectTrigger className="h-8 w-40 text-xs font-bold rounded-full border" aria-label="مرتب‌سازی">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent dir="rtl">
                  {SORTS.map((s) => (
                    <SelectItem key={s.v} value={s.v} className="text-xs font-bold">{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {lookupsError && !lookups && (
            <div className="mt-2">
              <ErrorState compact title="فهرست امکانات و فیلترها بارگیری نشد" desc="فیلترهای امکانات موقتاً در دسترس نیستند." onRetry={() => void refetchLookups()} />
            </div>
          )}
          {/* ── چیپ‌های سریع انواع و امکانات (کلیک = فعال/غیرفعال) ── */}
          <div className="flex items-center gap-1.5 mt-2 overflow-x-auto scrollbar-none pb-0.5">
            {Object.entries(STAY_TYPES_FA).map(([k, label]) => {
              const on = state.filters.types.includes(k);
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => patchFilters({ types: toggleIn(state.filters.types, k) })}
                  className={cn(
                    "flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
                    on ? "border-primary text-primary bg-primary/5" : "bg-card hover:border-primary/40"
                  )}
                  aria-pressed={on}
                >
                  {on && <X className="h-3 w-3" />} {label}
                </button>
              );
            })}
            {quickAmenities.map((a) => {
              const on = state.filters.amenities.includes(a.key);
              return (
                <button
                  key={a.key}
                  type="button"
                  onClick={() => patchFilters({ amenities: toggleIn(state.filters.amenities, a.key) })}
                  className={cn(
                    "flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
                    on ? "border-primary text-primary bg-primary/5" : "bg-card hover:border-primary/40"
                  )}
                  aria-pressed={on}
                >
                  {on && <X className="h-3 w-3" />} {a.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── نان‌مسیر + تیتر ججیگا + شمارنده ── */}
      <div className="mx-auto w-full max-w-[1400px] px-3 md:px-6 pt-4">
        <nav className="text-[11px] text-muted-foreground flex items-center gap-1 mb-2 flex-wrap" aria-label="مسیر">
          <a href="/" className="hover:text-primary">منو اصلی</a>
          <span>/</span>
          <a href="/stay" className="hover:text-primary">اجاره روزانه ویلا</a>
          <span>/</span>
          <span className="text-foreground font-bold">{place.name === ALL_PLACES ? "همه اقامتگاه‌ها" : place.name}</span>
        </nav>
        <h1 className="text-xl md:text-2xl font-black leading-relaxed">
          {h1Base}
          {!isLoading && total > 0 && priceRange.min != null && priceRange.max != null && (
            <span className="block md:inline md:mr-2 text-sm md:text-base font-bold text-muted-foreground">
              | {faNum(total)} واحد از {shortMoney(priceRange.min)} تا {shortMoney(priceRange.max)}
            </span>
          )}
        </h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
          <p className="text-xs md:text-sm text-muted-foreground leading-7">
            {nights > 0
              ? `اقامت برای ${faNum(nights)} شب${state.adults + state.children > 0 ? ` برای ${faNum(state.adults + state.children)} نفر` : ""} — فقط اقامتگاه‌هایی که در این بازه قابل رزرو هستند نمایش داده می‌شوند.`
              : place.description || `برای اجاره روزانه ویلا و باغ‌ویلا در ${place.name}، قیمت هر شب، ظرفیت، امکانات و موقعیت اقامتگاه‌ها را بررسی کنید.`}
          </p>
          <p className="text-xs font-bold text-foreground" aria-live="polite">
            {isLoading
              ? "در حال جستجو…"
              : total > 0
                ? <>{faNum(total)} اقامتگاه از <b className="text-primary">{priceRange.min != null ? money(priceRange.min) : "—"}</b> تومان{isFetching && !isLoading ? " · به‌روزرسانی…" : ""}</>
                : null}
          </p>
        </div>
        {bboxActive && <p className="text-[11px] mt-1 text-primary font-bold">فیلتر ناحیه نقشه فعال است — نتایج به محدوده فعلی نقشه محدود شده‌اند.</p>}
        {circleSelection && <p className="text-[11px] mt-1 text-blue-700 font-bold">فیلتر دایره‌ای نقشه فعال است — فقط اقامتگاه‌های داخل شعاع انتخابی نمایش داده می‌شوند.</p>}
      </div>

      <div className="mx-auto w-full max-w-[1400px] px-3 md:px-6 pb-2">
        <div className="flex flex-col gap-3 rounded-2xl border border-primary/15 bg-primary/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-black text-foreground">میزبان ویلا یا باغ‌ویلا هستید؟</p>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">
              اقامتگاه خود را با تصاویر واقعی، امکانات، موقعیت و قیمت هر شب ثبت و مدیریت کنید.
            </p>
          </div>
          <a href="/host/stays" className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl bg-primary px-4 py-2.5 text-xs font-black text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            ثبت یا مدیریت اقامتگاه
          </a>
        </div>
      </div>

      {/* ── تب موبایل لیست/نقشه ── */}
      <div className="lg:hidden sticky top-[104px] z-30 bg-background/90 backdrop-blur border-b px-3 py-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => applyState((s) => ({ ...s, mode: "list" }), { replace: true, keepBbox: true })}
            className={cn("flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-black transition-colors",
              state.mode === "list" ? "bg-primary text-primary-foreground border-primary" : "bg-card")}
            aria-pressed={state.mode === "list"}
          >
            <List className="h-4 w-4" /> لیست
          </button>
          <button
            type="button"
            onClick={() => applyState((s) => ({ ...s, mode: "map" }), { replace: true, keepBbox: true })}
            className={cn("flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-black transition-colors",
              state.mode === "map" ? "bg-primary text-primary-foreground border-primary" : "bg-card")}
            aria-pressed={state.mode === "map"}
          >
            <MapIcon className="h-4 w-4" /> نقشه
          </button>
        </div>
      </div>

      {/* ── بدنه: Split View دسکتاپ (لیست راست، نقشه چپ — مثل ججیگا) ── */}
      <div id="vs-main" tabIndex={-1} className="mx-auto w-full max-w-[1400px] px-3 md:px-6 flex-1 outline-none">
        <div className={cn(
          "gap-5 py-4",
          state.mode === "map" ? "hidden lg:grid lg:grid-cols-[360px_1fr]" : "lg:grid lg:grid-cols-[1fr_500px]"
        )}>
          {/* لیست */}
          <div className="min-w-0">
            <div className={cn(state.mode === "map" && "hidden lg:block")}>
              {/* چیپ‌های فعال بالای نتایج (سبک ججیگا) */}
              {!isLoading && chips.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mb-3">
                  {chips.map((c) => (
                    <span key={c.key} className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-[11px] font-bold">
                      {c.label}
                      <button onClick={() => removeChip(c)} aria-label={`حذف فیلتر ${c.label}`} className="rounded-full p-2 -m-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive">
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                  <button onClick={resetAll} className="text-xs text-primary hover:underline mr-1">حذف همه</button>
                </div>
              )}
              {listBody}
            </div>
          </div>

          {/* نقشه (دسکتاپ) */}
          <div className="hidden lg:block">
            <div className="sticky top-[128px] h-[calc(100vh-150px)] overflow-hidden rounded-2xl">
              {mapElement}
            </div>
          </div>
        </div>

        {/* نقشه موبایل (حالت نقشه) */}
        {state.mode === "map" && (
          <div className="lg:hidden py-3">
            <div className="h-[calc(100vh-230px)] rounded-2xl overflow-hidden">{mapElement}</div>
          </div>
        )}
      </div>

      {/* ── جستجوهای مرتبط (سبک ججیگا، با تعداد واقعی) ── */}
      {!isLoading && related.length > 0 && (
        <section className="mx-auto w-full max-w-[1400px] px-3 md:px-6 pb-10 pt-2" aria-label="جستجوهای مرتبط">
          <h2 className="text-base font-black mb-3">جستجوهای مرتبط</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {related.map((r) => (
              <a
                key={r.href}
                href={r.href}
                className="flex items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2.5 text-xs font-bold hover:border-primary/40 transition-colors"
              >
                <span className="truncate">{r.label}</span>
                {r.count != null && r.count > 0 && (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-black text-muted-foreground">
                    ({faNum(r.count)})
                  </span>
                )}
              </a>
            ))}
          </div>
        </section>
      )}

      <Footer />
    </div>
  );
}
