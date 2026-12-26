"use client";

import { useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { addDaysStr, buildMonth, monthAdd, nowJalali, todayStr, faDate, faNum, J_WEEKDAYS } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { CalendarDays, ChevronRight, ChevronLeft } from "lucide-react";
import { toGregorian, toJalaali } from "jalaali-js";
import { CalendarRange } from "lucide-react";

/**
 * Jalali (Persian) date picker — fully Persian: month names, Saturday-first
 * weeks, RTL. Value/contract with the API stays Gregorian ISO (YYYY-MM-DD);
 * conversion is centralized in src/lib/fa.ts (jalaali-js).
 */
export function JalaliDatePicker({
  value,
  onChange,
  min,
  max,
  placeholder = "انتخاب تاریخ",
  clearable = false,
  className,
  buttonClassName,
  id,
}: {
  value: string; // Gregorian "YYYY-MM-DD" or ""
  onChange: (gregorianISO: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  clearable?: boolean;
  className?: string;
  buttonClassName?: string;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const today = useMemo(() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  }, []);
  const jalaliOf = (gregorian: string): { jy: number; jm: number } => {
    const [y, m, d] = gregorian.split("-").map(Number);
    const j = toJalaali(y, m, d);
    return { jy: j.jy, jm: j.jm };
  };
  const [cursor, setCursor] = useState(() => (value ? jalaliOf(value) : nowJalali()));

  const month = useMemo(() => buildMonth(cursor.jy, cursor.jm, min, max), [cursor, min, max]);

  const disabled = (d: string): boolean => Boolean((min && d < min) || (max && d > max));

  return (
    <span className={cn("inline-flex", className)}>
      <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) setCursor(value ? jalaliOf(value) : nowJalali()); }}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            className={cn("w-full justify-between font-normal", !value && "text-muted-foreground", buttonClassName)}
            aria-haspopup="dialog"
          >
            <span className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-muted-foreground" />
              {value ? faDate(value) : placeholder}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-3" align="end" dir="rtl">
          {/* header */}
          <div className="flex items-center justify-between mb-2">
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8"
              aria-label="ماه قبل"
              onClick={() => setCursor((c) => monthAdd(c.jy, c.jm, -1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <div className="text-sm font-bold">{month.monthName}</div>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8"
              aria-label="ماه بعد"
              onClick={() => setCursor((c) => monthAdd(c.jy, c.jm, 1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
          </div>
          {/* weekdays (Saturday-first) */}
          <div className="grid grid-cols-7 gap-1 mb-1">
            {J_WEEKDAYS.map((w, i) => (
              <div key={i} className="text-center text-[11px] text-muted-foreground py-1">{w}</div>
            ))}
          </div>
          {/* days */}
          <div className="grid grid-cols-7 gap-1" role="grid" aria-label="تقویم شمسی">
            {month.weeks.flat().map((d, i) =>
              d === null ? (
                <span key={i} />
              ) : (
                <button
                  key={i}
                  type="button"
                  disabled={disabled(d)}
                  onClick={() => { onChange(d); setOpen(false); }}
                  className={cn(
                    "h-9 rounded-lg text-sm tabular-nums transition-colors",
                    d === value && "bg-primary text-primary-foreground font-bold",
                    d !== value && d === today && "bg-primary/10 text-primary font-bold",
                    d !== value && d !== today && !disabled(d) && "hover:bg-muted",
                    disabled(d) && "text-muted-foreground/40 cursor-not-allowed"
                  )}
                  aria-pressed={d === value}
                  aria-label={faDate(d, { withYear: false })}
                >
                  {faNum(Number(d.split("-")[2]))}
                </button>
              )
            )}
          </div>
          {/* footer */}
          <div className="flex items-center justify-between mt-3 pt-2 border-t">
            <Button type="button" variant="ghost" size="sm" className="h-8 text-xs"
              disabled={disabled(today)}
              onClick={() => { onChange(today); setOpen(false); }}>
              امروز
            </Button>
            {clearable && value && (
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs text-muted-foreground"
                onClick={() => { onChange(""); setOpen(false); }}>
                پاک کردن
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}

/** Date-range pair (from/to) — values remain Gregorian ISO for API compatibility. */
export function JalaliDateRange({ from, to, onFrom, onTo, className, presets = false }: {
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
  className?: string;
  /** Adds SMS.ir-inspired quick filters for administrative reporting screens. */
  presets?: boolean;
}) {
  const ranges = useMemo(() => {
    const today = todayStr();
    const [gy, gm, gd] = today.split("-").map(Number);
    const currentJalali = toJalaali(gy, gm, gd);
    const currentMonthStart = toGregorian(currentJalali.jy, currentJalali.jm, 1);
    const previousJalaliMonth = monthAdd(currentJalali.jy, currentJalali.jm, -1);
    const previousMonthStart = toGregorian(previousJalaliMonth.jy, previousJalaliMonth.jm, 1);
    const iso = (date: { gy: number; gm: number; gd: number }) =>
      `${date.gy}-${String(date.gm).padStart(2, "0")}-${String(date.gd).padStart(2, "0")}`;
    const monthStart = iso(currentMonthStart);
    const previousStart = iso(previousMonthStart);

    return [
      { id: "today", label: "امروز", from: today, to: today },
      { id: "yesterday", label: "دیروز", from: addDaysStr(today, -1), to: addDaysStr(today, -1) },
      { id: "last-7-days", label: "۷ روز گذشته", from: addDaysStr(today, -6), to: today },
      { id: "last-30-days", label: "۳۰ روز گذشته", from: addDaysStr(today, -29), to: today },
      { id: "this-month", label: "ماه جاری", from: monthStart, to: today },
      { id: "previous-month", label: "ماه گذشته", from: previousStart, to: addDaysStr(monthStart, -1) },
    ];
  }, []);

  const activePreset = ranges.find((range) => range.from === from && range.to === to)?.id;
  const rangeSummary = from && to
    ? `${faDate(from)} تا ${faDate(to)}`
    : from ? `از ${faDate(from)}`
      : to ? `تا ${faDate(to)}`
        : "همه زمان‌ها";

  return (
    <div className={cn(presets ? "vs-date-range" : "flex flex-wrap items-center gap-2", className)} dir="rtl">
      {presets && (
        <>
          <div className="vs-date-range-header">
            <div className="flex min-w-0 items-center gap-2">
              <span className="vs-date-range-icon"><CalendarRange className="h-4 w-4" /></span>
              <div className="min-w-0">
                <span className="block text-xs font-extrabold">بازه زمانی</span>
                <span className="block truncate text-[11px] text-muted-foreground">{rangeSummary}</span>
              </div>
            </div>
            {(from || to) && (
              <button type="button" className="vs-date-range-clear" onClick={() => { onFrom(""); onTo(""); }}>
                پاک کردن فیلتر
              </button>
            )}
          </div>
          <div className="vs-date-range-presets" aria-label="بازه‌های زمانی آماده">
            {ranges.map((range) => (
              <button
                key={range.id}
                type="button"
                className={cn("vs-date-range-preset", activePreset === range.id && "vs-date-range-preset-active")}
                aria-pressed={activePreset === range.id}
                onClick={() => { onFrom(range.from); onTo(range.to); }}
              >
                {range.label}
              </button>
            ))}
          </div>
          <div className="vs-date-range-fields">
            <div className="vs-date-range-field">
              <span>از تاریخ</span>
              <JalaliDatePicker value={from} onChange={onFrom} max={to || undefined} clearable placeholder="انتخاب تاریخ شروع" className="min-w-0 w-full" buttonClassName="h-10" />
            </div>
            <span className="vs-date-range-separator">تا</span>
            <div className="vs-date-range-field">
              <span>تا تاریخ</span>
              <JalaliDatePicker value={to} onChange={onTo} min={from || undefined} clearable placeholder="انتخاب تاریخ پایان" className="min-w-0 w-full" buttonClassName="h-10" />
            </div>
          </div>
        </>
      )}
      {!presets && (
        <>
          <JalaliDatePicker value={from} onChange={onFrom} max={to || undefined} clearable placeholder="از تاریخ" className="w-40" />
          <span className="text-muted-foreground text-sm">تا</span>
          <JalaliDatePicker value={to} onChange={onTo} min={from || undefined} clearable placeholder="تا تاریخ" className="w-40" />
        </>
      )}
    </div>
  );
}
