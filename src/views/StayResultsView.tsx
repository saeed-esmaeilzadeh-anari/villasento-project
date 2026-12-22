"use client";

/**
 * نمای نتایج اقامتگاه‌ها (سبک جاباما، ارتقایافته):
 * - هدر جستجو چسبان (مقصد | تاریخ شمسی | نفرات) + چیپ‌های فیلتر + مرتب‌سازی
 * - دسکتاپ: Split View — لیست + نقشه تمام‌ارتفاع هم‌گام (hover/کلیک ⇄ مارکر)
 * - موبایل: تب لیست/نقشه + Drawer فیلترها، بدون اسکرول افقی
 * - حالت URL کامل (جاباما-سازگار): checkIn/checkOut شمسی، adults/children،
 *   فیلترها، sort، mode، page — رفرش/بازگشت/اشتراک‌گذاری همه حفظ می‌شود.
 * - سه حالت کامل: Skeleton / Empty / Error
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { api, type StaySearchResponseT, type Lookups } from "@/lib/api";
import { StaySearchHeader, type StayPlaceMeta } from "@/components/site/StaySearchHeader";
import { parseStayUrl, stayUrlFromState, buildStayApiQuery, type StayQueryState, type StayScope } from "@/lib/stayUrl";
import { StayFilters, activeFilterCount, STAY_FILTERS_EMPTY, type StayFilterState } from "@/components/site/StayFilters";
import { StayCard } from "@/components/site/StayCard";
import { StayMap, type MapBBox, type StayMapPin } from "@/components/site/StayMap";
import { EmptyState, StayCardSkeleton } from "@/components/site/misc";
import { STAY_TYPES_FA } from "@/lib/stayConstants";
import { isoToJalaliStr, faNum, nightsBetween } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { List, Map as MapIcon, ChevronRight, ChevronLeft, RotateCcw, Loader2, SearchX } from "lucide-react";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";

const SORTS = [
  { v: "NEWEST", label: "پیشنهاد ویلاسنتو" },
  { v: "PRICE_ASC", label: "ارزان‌ترین" },
  { v: "PRICE_DESC", label: "گران‌ترین" },
  { v: "RATING", label: "بالاترین امتیاز" },
  { v: "MOST_VIEWED", label: "پربازدیدترین" },
];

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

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
      if (!opts?.keepBbox) { setBboxActive(false); setPendingBbox(null); }
      return s;
    });
  }, []);

  const apiQuery = useMemo(
    () => buildStayApiQuery(state, bboxActive ? pendingBbox : null, scope),
    [state, bboxActive, pendingBbox, scope]
  );

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["stays-search", apiQuery],
    queryFn: () => api.get<StaySearchResponseT>(`/api/stays${apiQuery}`),
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

  const { data: lookups } = useQuery({
    queryKey: ["lookups"],
    queryFn: () => api.get<Lookups>("/api/lookups"),
    staleTime: 10 * 60 * 1000,
  });

  const pins: StayMapPin[] = useMemo(
    () => (data?.pins ?? []).map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, title: p.title, price: p.price, image: p.image })),
    [data]
  );

  // کارت ⇄ مارکر: انتخاب مارکر، کارت را در لیست پیدا و به آن اسکرول می‌کند
  useEffect(() => {
    if (!selectedId) return;
    const el = document.getElementById(`stay-card-${selectedId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [selectedId]);

  const nights = state.checkIn && state.checkOut ? nightsBetween(state.checkIn, state.checkOut) : 0;
  const total = data?.total ?? 0;
  const activeFilters = activeFilterCount(state.filters);

  const patchFilters = (patch: Partial<StayFilterState>) =>
    applyState((s) => ({ ...s, filters: { ...s.filters, ...patch }, page: 1 }));

  const resetAll = () =>
    applyState((s) => ({ ...s, filters: { ...STAY_FILTERS_EMPTY }, checkIn: "", checkOut: "", adults: 0, children: 0, page: 1, sort: "NEWEST" }));

  const searchHere = (b: MapBBox) => { setPendingBbox(b); setBboxActive(true); };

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
      focus={focusTarget}
      className="h-full w-full"
    />
  );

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
          <div className="flex items-center gap-2 mt-2.5 overflow-x-auto scrollbar-none">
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
        </div>
      </div>

      {/* ── عنوان و شمارنده ── */}
      <div className="mx-auto w-full max-w-[1400px] px-3 md:px-6 pt-4">
        <nav className="text-[11px] text-muted-foreground flex items-center gap-1 mb-2" aria-label="مسیر">
          <a href="/" className="hover:text-primary">خانه</a>
          <span>/</span>
          <a href="/stay" className="hover:text-primary">اقامتگاه‌ها</a>
          <span>/</span>
          <span className="text-foreground font-bold">{place.name}</span>
        </nav>
        <h1 className="text-xl md:text-2xl font-black leading-relaxed">
          {place.name === "همه مقاصد" ? "اجاره روزانه ویلا و باغ‌ویلا" : `اجاره روزانه ویلا در ${place.name}`}
          {!isLoading && total > 0 && (
            <span className="text-sm md:text-base font-bold text-muted-foreground mr-2">({faNum(total)} مورد)</span>
          )}
        </h1>
        <p className="text-xs md:text-sm text-muted-foreground leading-7 mt-1.5 max-w-3xl">
          {nights > 0
            ? `اقامت برای ${faNum(nights)} شب${state.adults + state.children > 0 ? ` برای ${faNum(state.adults + state.children)} نفر` : ""} — فقط اقامتگاه‌هایی که در این بازه قابل رزرو هستند نمایش داده می‌شوند.`
            : place.description || `برای اجاره روزانه ویلا و باغ‌ویلا در ${place.name}، قیمت هر شب، ظرفیت، امکانات و موقعیت اقامتگاه‌ها را بررسی کنید.`}
          {bboxActive && <span className="block text-[11px] mt-1 text-primary font-bold">فیلتر ناحیه نقشه فعال است — نتایج به محدوده فعلی نقشه محدود شده‌اند.</span>}
        </p>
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

      {/* ── بدنه: Split View دسکتاپ ── */}
      <div className="mx-auto w-full max-w-[1400px] px-3 md:px-6 flex-1">
        <div className={cn(
          "gap-5 py-4",
          state.mode === "map" ? "hidden lg:grid lg:grid-cols-[360px_1fr]" : "lg:grid lg:grid-cols-[1fr_500px]"
        )}>
          {/* لیست */}
          <div ref={listRef} className={cn("min-w-0", state.mode === "map" ? "" : "")}>
            {/* موبایل: در حالت نقشه لیست مخفی می‌شود */}
            <div className={cn(state.mode === "map" && "hidden lg:block")}>
              {isLoading ? (
                <div className="grid gap-3">
                  {Array.from({ length: 6 }).map((_, i) => <StayCardSkeleton key={i} />)}
                </div>
              ) : error ? (
                <EmptyState
                  icon={<SearchX className="h-8 w-8 text-destructive" />}
                  title="خطا در دریافت نتایج"
                  desc="ارتباط با سرور برقرار نشد؛ دوباره تلاش کنید."
                  action={<button onClick={() => refetch()} className="rounded-xl bg-primary text-primary-foreground text-sm font-black px-5 py-2.5 inline-flex items-center gap-2"><RotateCcw className="h-4 w-4" /> تلاش مجدد</button>}
                />
              ) : total === 0 ? (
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
              ) : data ? (
                <div className="grid gap-3">
                  {data.items.map((p) => (
                    <div key={p.id} id={`stay-card-${p.id}`}>
                      <StayCard
                        p={p}
                        onHover={(id) => setHoverId(id)}
                        selected={hoverId === p.id || selectedId === p.id}
                      />
                    </div>
                  ))}
                  {isFetching && (
                    <div className="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> به‌روزرسانی نتایج…
                    </div>
                  )}
                </div>
              ) : null}

              {/* صفحه‌بندی */}
              {!isLoading && data && data.totalPages > 1 && (
                <div className="flex items-center justify-center gap-1.5 mt-6" dir="ltr">
                  <button
                    disabled={state.page <= 1}
                    onClick={() => applyState((s) => ({ ...s, page: s.page - 1 }))}
                    className="rounded-lg border p-2 disabled:opacity-30 hover:border-primary/50"
                    aria-label="صفحه قبل"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  {Array.from({ length: Math.min(5, data.totalPages) }).map((_, i) => {
                    const start = Math.max(1, Math.min(state.page - 2, data.totalPages - 4));
                    const pageNum = start + i;
                    if (pageNum > data.totalPages) return null;
                    return (
                      <button
                        key={pageNum}
                        onClick={() => applyState((s) => ({ ...s, page: pageNum }))}
                        className={cn("rounded-lg border px-3.5 py-1.5 text-sm font-black tabular-nums",
                          pageNum === state.page ? "bg-primary text-primary-foreground border-primary" : "hover:border-primary/50")}
                        aria-current={pageNum === state.page ? "page" : undefined}
                      >
                        {faNum(pageNum)}
                      </button>
                    );
                  })}
                  <button
                    disabled={state.page >= data.totalPages}
                    onClick={() => applyState((s) => ({ ...s, page: s.page + 1 }))}
                    className="rounded-lg border p-2 disabled:opacity-30 hover:border-primary/50"
                    aria-label="صفحه بعد"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* نقشه (دسکتاپ) */}
          <div className="hidden lg:block">
            <div className={cn(
              "sticky overflow-hidden rounded-2xl",
              state.mode === "map" ? "top-[128px] h-[calc(100vh-150px)]" : "top-[128px] h-[calc(100vh-150px)]"
            )}>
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

      <Footer />
    </div>
  );
}
