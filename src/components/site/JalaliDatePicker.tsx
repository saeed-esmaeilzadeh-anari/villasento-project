"use client";

import { useMemo } from "react";
import { VsDatePicker } from "@/components/date/vs-calendar";
import { addDaysStr, monthAdd, todayStr, faDate, J_WEEKDAYS } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { CalendarDays, CalendarRange, X } from "lucide-react";
import { toGregorian, toJalaali } from "jalaali-js";

/**
 * Jalali (Persian) date picker — fully Persian: month names, Saturday-first
 * weeks, RTL, Persian digits. Value/contract with the API stays Gregorian ISO
 * (YYYY-MM-DD); conversion is centralized in src/lib/fa.ts (jalaali-js) and
 * src/components/date/vs-calendar.tsx (react-date-object).
 *
 * Engine note (UI standardization, phase 3): the calendar engine is the unified
 * `VsDatePicker` (React Multi Date Picker). The public props/behavior of this
 * component are unchanged, so all existing call sites keep working.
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
  const disabledToday = useMemo(() => Boolean((min && todayStr() < min) || (max && todayStr() > max)), [min, max]);

  return (
    <span className={cn("inline-flex", className)}>
      <VsDatePicker
        id={id}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        placeholder={placeholder}
        weekDays={J_WEEKDAYS}
        // buttonClassName فقط برای دکمه است؛ دادن آن به VsDatePicker روی پنجره تقویم
        // اعمال می‌شود (مثلاً h-10 تقویم را به ارتفاع ۴۰ پیکسل می‌برید).
        containerClassName="w-full"
        renderTrigger={(_display, openCalendar) => (
          <span className="relative inline-flex w-full">
            <button
              type="button"
              onClick={openCalendar}
              className={cn(
                "inline-flex h-10 w-full items-center justify-between gap-2 rounded-xl border bg-card px-3 text-sm font-normal transition-colors hover:border-primary/40",
                !value && "text-muted-foreground",
                clearable && value && "pl-9", // جای دکمه پاک‌کردن تا روی سال نیفتد
                buttonClassName,
              )}
              aria-haspopup="dialog"
            >
              <span className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-muted-foreground" />
                {value ? faDate(value) : placeholder}
              </span>
            </button>
            {clearable && value && (
              <button
                type="button"
                aria-label="پاک کردن تاریخ"
                className="absolute left-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={(e) => { e.stopPropagation(); onChange(""); }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </span>
        )}
      />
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
