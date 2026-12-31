"use client";

/**
 * هدر جستجوی اقامتگاه‌ها — مشابه جاباما اما با هویت بصری ویلاسنتو:
 * مقصد | تاریخ ورود/خروج (شمسی) | نفرات | دکمه جستجو.
 * تغییر مقصد به صفحه واقعی /stay/{slug} ناوبری می‌کند؛ تاریخ/نفرات در URL
 * ذخیره می‌شوند (فرمت جاباما: checkIn=1405-09-03&checkOut=1405-09-19).
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { JalaliRangeCalendar } from "@/components/site/JalaliRangeCalendar";
import { GuestsSelector, type Guests } from "@/components/site/GuestsSelector";
import { api, type RegionsTree } from "@/lib/api";
import { faDate, faNum, nightsBetween } from "@/lib/fa";
import { stayUrlDatesToISO } from "@/lib/stayUrl";
import { cn } from "@/lib/utils";
import { MapPin, CalendarDays, Search, X, ChevronDown, House } from "lucide-react";

export type StayPlaceMeta = {
  name: string;
  typeLabel?: string;
  description?: string;
};

export function StaySearchHeader({
  place,
  onPlace,
  dates,
  onDates,
  guests,
  onGuests,
  onSearch,
  className,
}: {
  place: StayPlaceMeta | null;
  /** اگر داده شود، انتخاب مقصد صفحه را عوض نمی‌کند */
  onPlace?: (p: { name: string; nameEn: string; typeLabel: string }) => void;
  dates: { checkIn: string; checkOut: string };
  onDates: (d: { checkIn: string; checkOut: string }) => void;
  guests: Guests;
  onGuests: (g: Guests) => void;
  onSearch: () => void;
  className?: string;
}) {
  const [datesOpen, setDatesOpen] = useState(false);
  const [guestsOpen, setGuestsOpen] = useState(false);
  const [placeOpen, setPlaceOpen] = useState(false);
  const [calValue, setCalValue] = useState<{ checkIn: string; checkOut: string }>({
    checkIn: dates.checkIn,
    checkOut: dates.checkOut,
  });

  // مقاصد واقعی دیتابیس (Region tree — جاده سنتو، رضویه، ناظریه…)
  const { data: regionsData } = useQuery({
    queryKey: ["regions-tree"],
    queryFn: () => api.get<RegionsTree>("/api/regions"),
    staleTime: 10 * 60 * 1000,
  });
  const placeOptions = (() => {
    const flat: { name: string; nameEn: string; typeLabel: string }[] = [];
    const walk = (nodes: RegionsTree["tree"]) => {
      for (const n of nodes) {
        if (n.isActive && (n.type === "CITY" || n.type === "ROAD" || n.type === "VILLAGE" || n.type === "AREA" || n.type === "DEHESTAN")) {
          flat.push({ name: n.name, nameEn: n.nameEn, typeLabel: n.typeLabel });
        }
        walk(n.children ?? []);
      }
    };
    walk(regionsData?.tree ?? []);
    return flat.slice(0, 24);
  })();

  const nights = dates.checkIn && dates.checkOut ? nightsBetween(dates.checkIn, dates.checkOut) : 0;

  const datesLabel = dates.checkIn
    ? dates.checkOut
      ? `${faDate(dates.checkIn, { withYear: false })} تا ${faDate(dates.checkOut, { withYear: false })}`
      : faDate(dates.checkIn, { withYear: false })
    : "انتخاب تاریخ";

  return (
    <div className={cn("w-full", className)}>
      <div className="rounded-2xl border bg-card shadow-sm p-2 flex flex-col sm:flex-row sm:items-stretch gap-1 sm:gap-0">
        {/* مقصد */}
        <Popover open={placeOpen} onOpenChange={setPlaceOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-2 rounded-xl px-3 py-2.5 hover:bg-muted/70 transition-colors sm:min-w-[190px] text-sm font-bold"
            >
              <MapPin className="h-4 w-4 text-primary shrink-0" />
              <span className="truncate flex-1 text-right">{place ? place.name : "مقصد"}</span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-2 max-h-80 overflow-y-auto" align="start" dir="rtl">
            <div className="text-xs font-black text-muted-foreground px-2 py-1.5">مقاصد تأییدشده ویلاسنتو</div>
            {placeOptions.map((o) => (
              <a
                key={o.nameEn}
                href={`/stay/${o.nameEn}`}
                onClick={(e) => { setPlaceOpen(false); if (onPlace) { e.preventDefault(); onPlace(o); } }}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-muted transition-colors text-sm",
                  place?.name === o.name && "bg-primary/5 text-primary font-black"
                )}
              >
                <House className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-bold">{o.name}</span>
                <span className="text-[10px] text-muted-foreground">{o.typeLabel}</span>
              </a>
            ))}
            {placeOptions.length === 0 && (
              <div className="px-3 py-4 text-xs text-muted-foreground text-center">در حال بارگذاری مقاصد…</div>
            )}
          </PopoverContent>
        </Popover>

        <div className="hidden sm:block w-px bg-border my-2" />

        {/* تاریخ‌ها */}
        <Popover open={datesOpen} onOpenChange={(v) => { setDatesOpen(v); if (v) setCalValue({ checkIn: dates.checkIn, checkOut: dates.checkOut }); }}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-2 rounded-xl px-3 py-2.5 hover:bg-muted/70 transition-colors sm:min-w-[210px] text-sm font-bold"
            >
              <CalendarDays className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className={cn("truncate flex-1 text-right", !dates.checkIn && "text-muted-foreground font-normal")}>{datesLabel}</span>
              {nights > 0 && (
                <span className="shrink-0 rounded-full bg-primary/10 text-primary text-[10px] font-black px-2 py-0.5">
                  {faNum(nights)} شب
                </span>
              )}
              {dates.checkIn && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="پاک کردن تاریخ‌ها"
                  onClick={(e) => { e.stopPropagation(); onDates({ checkIn: "", checkOut: "" }); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onDates({ checkIn: "", checkOut: "" }); } }}
                  className="shrink-0 rounded-full p-0.5 hover:bg-muted text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[min(92vw,620px)] p-4" align="start" dir="rtl">
            <JalaliRangeCalendar
              value={calValue}
              onChange={(v) => setCalValue(v)}
              monthsShown={1}
            />
            <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t">
              <button
                type="button"
                className="text-xs font-bold text-muted-foreground hover:text-foreground px-2"
                onClick={() => { onDates({ checkIn: "", checkOut: "" }); setCalValue({ checkIn: "", checkOut: "" }); }}
              >
                پاک کردن
              </button>
              <button
                type="button"
                className="rounded-xl bg-primary text-primary-foreground text-sm font-black px-5 py-2 hover:opacity-90 transition-opacity"
                onClick={() => { onDates(calValue); setDatesOpen(false); }}
              >
                اعمال تاریخ‌ها
              </button>
            </div>
          </PopoverContent>
        </Popover>

        <div className="hidden sm:block w-px bg-border my-2" />

        {/* نفرات */}
        <div className={cn("flex-1", guestsOpen && "")}>
          <GuestsSelector
            value={guests}
            onChange={onGuests}
            triggerClassName="sm:justify-start"
          />
        </div>

        {/* جستجو */}
        <button
          type="button"
          onClick={onSearch}
          className="flex items-center justify-center gap-2 rounded-xl bg-primary text-primary-foreground text-sm font-black px-5 py-2.5 hover:opacity-90 transition-opacity shrink-0"
        >
          <Search className="h-4 w-4" /> جستجو
        </button>
      </div>
    </div>
  );
}


