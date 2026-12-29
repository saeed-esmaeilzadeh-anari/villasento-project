"use client";

/**
 * فیلترهای اقامتگاه — چیپ‌های ترکیب‌پذیر + Drawer موبایل؛ همه در URL ذخیره
 * می‌شوند و مقدارها فقط از داده واقعی (امکانات/انواع دیتابیس) می‌آیند.
 * + دکمه «N فیلتر» سبک ججیگا: شیت کناری با پنل کامل فیلترها.
 */

import { useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Checkbox } from "@/components/ui/checkbox";
import { STAY_TYPES_FA } from "@/lib/stayConstants";
import { faNum, compactFaPrice } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { SlidersHorizontal, X, ChevronDown } from "lucide-react";
import type { AmenityT } from "@/lib/api";

export type StayFilterState = {
  types: string[];
  bedrooms: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  amenities: string[];
  rating: number | null;
  instant: boolean;
};

export const STAY_FILTERS_EMPTY: StayFilterState = {
  types: [], bedrooms: null, minPrice: null, maxPrice: null,
  amenities: [], rating: null, instant: false,
};

const BEDROOM_OPTIONS = [1, 2, 3, 4, 5];
const RATING_OPTIONS = [
  { v: 3, label: "۳ و بالاتر" },
  { v: 4, label: "۴ و بالاتر" },
  { v: 4.5, label: "۴٫۵ و بالاتر" },
];

export function activeFilterCount(f: StayFilterState): number {
  return (f.types.length ? 1 : 0) + (f.bedrooms ? 1 : 0)
    + (f.minPrice != null || f.maxPrice != null ? 1 : 0)
    + (f.amenities.length ? 1 : 0) + (f.rating ? 1 : 0) + (f.instant ? 1 : 0);
}

// ───────────────────────── محتوای گروه‌های فیلتر (مشترک) ─────────────────────────

type GroupT = { key: string; label: string; active: boolean; content: React.ReactNode };

function buildFilterGroups(
  value: StayFilterState,
  onChange: (patch: Partial<StayFilterState>) => void,
  amenities: AmenityT[],
): GroupT[] {
  const toggleIn = (list: string[], v: string) => list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const priceBox = (
    <div className="grid grid-cols-2 gap-2 w-64">
      <label className="block">
        <span className="block text-[10px] text-muted-foreground font-bold mb-1">از (تومان/شب)</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={value.minPrice ?? ""}
          onChange={(e) => onChange({ minPrice: e.target.value ? Number(e.target.value) : null })}
          placeholder="۰"
          className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs font-bold"
          aria-label="حداقل قیمت شبانه"
        />
      </label>
      <label className="block">
        <span className="block text-[10px] text-muted-foreground font-bold mb-1">تا (تومان/شب)</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={value.maxPrice ?? ""}
          onChange={(e) => onChange({ maxPrice: e.target.value ? Number(e.target.value) : null })}
          placeholder="بدون سقف"
          className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs font-bold"
          aria-label="حداکثر قیمت شبانه"
        />
      </label>
      <div className="col-span-2 text-[10px] text-muted-foreground">
        {value.minPrice != null || value.maxPrice != null
          ? `بازه فعلی: ${value.minPrice != null ? compactFaPrice(value.minPrice) : "۰"} تا ${value.maxPrice != null ? compactFaPrice(value.maxPrice) : "∞"} تومان`
          : "قیمت هر شب اقامت"}
      </div>
    </div>
  );

  const typeBox = (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 w-64">
      {Object.entries(STAY_TYPES_FA).map(([key, label]) => (
        <label key={key} className="flex items-center gap-2 text-xs font-bold cursor-pointer">
          <Checkbox
            checked={value.types.includes(key)}
            onCheckedChange={() => onChange({ types: toggleIn(value.types, key) })}
            aria-label={label}
          />
          {label}
        </label>
      ))}
    </div>
  );

  const amenityBox = (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 w-72 max-h-56 overflow-y-auto">
      {amenities.map((a) => (
        <label key={a.key} className="flex items-center gap-2 text-xs font-bold cursor-pointer">
          <Checkbox
            checked={value.amenities.includes(a.key)}
            onCheckedChange={() => onChange({ amenities: toggleIn(value.amenities, a.key) })}
            aria-label={a.name}
          />
          {a.name}
        </label>
      ))}
    </div>
  );

  const bedroomBox = (
    <div className="flex flex-wrap gap-1.5 w-56">
      {BEDROOM_OPTIONS.map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => onChange({ bedrooms: value.bedrooms === n ? null : n })}
          className={cn(
            "rounded-lg border px-3 py-1.5 text-xs font-black transition-colors",
            value.bedrooms === n ? "bg-primary text-primary-foreground border-primary" : "hover:border-primary/50"
          )}
        >
          {faNum(n)}+
        </button>
      ))}
    </div>
  );

  const ratingBox = (
    <div className="flex flex-col gap-1.5 w-48">
      {RATING_OPTIONS.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange({ rating: value.rating === o.v ? null : o.v })}
          className={cn(
            "rounded-lg border px-3 py-1.5 text-xs font-black transition-colors text-right",
            value.rating === o.v ? "bg-primary text-primary-foreground border-primary" : "hover:border-primary/50"
          )}
        >
          امتیاز {o.label}
        </button>
      ))}
    </div>
  );

  return [
    { key: "types", label: "نوع اقامتگاه", active: value.types.length > 0, content: typeBox },
    { key: "price", label: "قیمت", active: value.minPrice != null || value.maxPrice != null, content: priceBox },
    { key: "bedrooms", label: "اتاق خواب", active: value.bedrooms != null, content: bedroomBox },
    { key: "amenities", label: "امکانات", active: value.amenities.length > 0, content: amenityBox },
    { key: "rating", label: "امتیاز", active: value.rating != null, content: ratingBox },
    { key: "instant", label: "رزرو فوری", active: value.instant, content: (
      <label className="flex items-center gap-2 text-xs font-bold cursor-pointer w-48">
        <Checkbox
          checked={value.instant}
          onCheckedChange={(v) => onChange({ instant: v === true })}
          aria-label="فقط اقامتگاه‌های رزرو فوری"
        />
        فقط اقامتگاه‌های با رزرو فوری
      </label>
    ) },
  ];
}

/** پنل کامل فیلترها (شیت کناری ججیگا / دراور موبایل) — گروه‌ها پشت سر هم */
export function StayFilterPanelContent({
  value,
  onChange,
  amenities,
  onDone,
}: {
  value: StayFilterState;
  onChange: (patch: Partial<StayFilterState>) => void;
  amenities: AmenityT[];
  onDone?: () => void;
}) {
  const groups = buildFilterGroups(value, onChange, amenities);
  const active = activeFilterCount(value);
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.key}>
          <div className="text-xs font-black mb-2 flex items-center gap-1.5">
            {g.label}
            {g.active && <span className="rounded-full bg-primary text-primary-foreground text-[9px] w-4 h-4 grid place-items-center">✓</span>}
          </div>
          {g.content}
        </div>
      ))}
      <div className="flex gap-2 pt-2 border-t">
        <button
          type="button"
          onClick={() => onChange({ ...STAY_FILTERS_EMPTY })}
          className="flex-1 rounded-xl border text-xs font-black py-2.5"
        >
          پاک کردن همه
        </button>
        <button
          type="button"
          onClick={onDone}
          className="flex-1 rounded-xl bg-primary text-primary-foreground text-xs font-black py-2.5"
        >
          مشاهده نتایج با {faNum(active)} فیلتر
        </button>
      </div>
    </div>
  );
}

// ───────────────────────── دکمه «N فیلتر» سبک ججیگا ─────────────────────────

/**
 * دکمه «۷ فیلتر» در ردیف چیپ‌ها (مثل jajiga.com/s/cottage) — شیت کناری با
 * پنل کامل فیلترها. شمارنده = تعداد گروه فیلتر فعال.
 */
export function StayFiltersPanelButton({
  value,
  onChange,
  amenities,
  className,
}: {
  value: StayFilterState;
  onChange: (patch: Partial<StayFilterState>) => void;
  amenities: AmenityT[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const active = activeFilterCount(value);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded-full border bg-card px-3.5 py-1.5 text-xs font-black transition-colors",
            active > 0 ? "border-primary text-primary bg-primary/5" : "hover:border-primary/40",
            className
          )}
          aria-haspopup="dialog"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {active > 0 ? `${faNum(active)} فیلتر` : "فیلترها"}
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="w-[min(92vw,380px)] overflow-y-auto p-4" dir="rtl">
        <SheetHeader className="pb-2">
          <SheetTitle className="text-sm">فیلترهای جستجو</SheetTitle>
        </SheetHeader>
        <StayFilterPanelContent
          value={value}
          onChange={onChange}
          amenities={amenities}
          onDone={() => setOpen(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

// ───────────────────────── چیپ‌های سرور (رفتار قبلی، دست‌نخورده) ─────────────────────────

export function StayFilters({
  value,
  onChange,
  amenities,
  className,
}: {
  value: StayFilterState;
  onChange: (patch: Partial<StayFilterState>) => void;
  amenities: AmenityT[];
  className?: string;
}) {
  const active = activeFilterCount(value);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const groups = buildFilterGroups(value, onChange, amenities);

  const body = (
    <div className="flex flex-wrap items-center gap-1.5">
      {groups.map((g) => (
        <div key={g.key} className="relative">
          <button
            type="button"
            onClick={() => setOpenGroup(openGroup === g.key ? null : g.key)}
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors bg-card",
              g.active ? "border-primary text-primary bg-primary/5" : "hover:border-primary/40"
            )}
            aria-expanded={openGroup === g.key}
          >
            {g.label}
            {g.active && <span className="rounded-full bg-primary text-primary-foreground text-[9px] w-4 h-4 grid place-items-center">✓</span>}
            <ChevronDown className="h-3 w-3 opacity-60" />
          </button>
          {openGroup === g.key && (
            <>
              {/* click-away */}
              <div className="fixed inset-0 z-40" onClick={() => setOpenGroup(null)} />
              <div className="absolute top-full mt-1.5 right-0 z-50 rounded-xl border bg-popover shadow-lg p-3">
                {g.content}
              </div>
            </>
          )}
        </div>
      ))}
      {active > 0 && (
        <button
          type="button"
          onClick={() => onChange({ ...STAY_FILTERS_EMPTY })}
          className="flex items-center gap-1 rounded-full border border-dashed px-3 py-1.5 text-xs font-bold text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors"
        >
          <X className="h-3 w-3" /> پاک کردن همه ({faNum(active)})
        </button>
      )}
    </div>
  );

  return (
    <div className={cn("flex items-center gap-2", className)}>
      {/* موبایل: دکمه کشوی فیلترها */}
      <div className="md:hidden">
        <Sheet open={openGroup === "__sheet__"} onOpenChange={(v) => setOpenGroup(v ? "__sheet__" : null)}>
          <SheetTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-full border bg-card px-3.5 py-1.5 text-xs font-black"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              فیلترها
              {active > 0 && (
                <span className="rounded-full bg-primary text-primary-foreground text-[9px] px-1.5">{faNum(active)}</span>
              )}
            </button>
          </SheetTrigger>
          <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto p-4" dir="rtl">
            <SheetHeader className="pb-2">
              <SheetTitle className="text-sm">فیلترهای جستجو</SheetTitle>
            </SheetHeader>
            <StayFilterPanelContent
              value={value}
              onChange={onChange}
              amenities={amenities}
              onDone={() => setOpenGroup(null)}
            />
          </SheetContent>
        </Sheet>
      </div>
      {/* دسکتاپ: چیپ‌ها */}
      <div className="hidden md:block">{body}</div>
    </div>
  );
}
