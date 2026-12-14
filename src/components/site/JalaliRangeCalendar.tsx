"use client";

/**
 * تقویم شمسی بازه‌ای (ورود/خروج) — همه‌چیز فارسی و RTL، شنبه‌شروع.
 * - نمایش قیمت هر شب + شب‌های مسدود/رزروشده غیرفعال (وقتی داده در دسترس باشد)
 * - انتخاب نامعتبر خودکار اصلاح می‌شود (خروج ≤ ورود → شروع مجدد؛ کمتر از حداقل شب → تمدید خودکار)
 * - قرارداد مقدارها Gregorian ISO است؛ نمایش/ناوبری کامل شمسی (jalaali-js)
 */

import { useMemo, useState } from "react";
import { buildMonth, monthAdd, nowJalali, faDate, faNum, J_WEEKDAYS, addDaysStr, todayStr, nightsBetween, compactFaPrice, type JMonthInfo } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { ChevronRight, ChevronLeft } from "lucide-react";

export type CalNightData = { price?: number; disabled: boolean };

export function JalaliRangeCalendar({
  value,
  onChange,
  nights,
  minNights = 1,
  monthsShown = 2,
  maxMonthsAhead = 12,
  className,
}: {
  value: { checkIn: string; checkOut: string };
  onChange: (v: { checkIn: string; checkOut: string }) => void;
  /** قیمت/وضعیت هر شب Gregorian ISO — بدون آن، همه روزهای آینده فعال‌اند */
  nights?: Map<string, CalNightData>;
  minNights?: number;
  monthsShown?: number;
  maxMonthsAhead?: number;
  className?: string;
}) {
  const today = useMemo(() => todayStr(), []);
  const now = useMemo(() => nowJalali(), []);
  const [cursor, setCursor] = useState(now);
  // مرحله فعال انتخاب: وقتی بازه کامل شد، کلیک بعدی = شروع بازه جدید
  const [forceStep, setForceStep] = useState<"in" | "out" | null>(null);
  const derivedStep: "in" | "out" = value.checkIn && value.checkOut ? "in" : "out";
  const step = forceStep ?? derivedStep;

  const nightData = (d: string): CalNightData => {
    if (d < today) return { disabled: true };
    if (!nights) return { disabled: false };
    return nights.get(d) ?? { disabled: true }; // خارج از افق داده → غیرفعال
  };

  const pick = (d: string) => {
    const info = nightData(d);
    if (info.disabled) return;
    if (step === "in" || !value.checkIn) {
      // شروع بازه جدید؛ اگر خروج قبلی بعد از روز جدید است پاک می‌شود
      const co = value.checkOut && value.checkOut > d ? value.checkOut : "";
      onChange({ checkIn: d, checkOut: co });
      setForceStep("out");
      return;
    }
    // مرحله خروج
    if (d <= value.checkIn) {
      onChange({ checkIn: d, checkOut: "" });
      setForceStep("out");
      return;
    }
    let checkOut = d;
    if (nightsBetween(value.checkIn, d) < minNights) {
      // اصلاح خودکار بازه نامعتبر: حداقل مدت اقامت
      const extended = addDaysStr(value.checkIn, minNights);
      const ext = nightData(extended);
      checkOut = ext.disabled ? d : extended;
      if (checkOut <= value.checkIn) checkOut = d;
    }
    onChange({ checkIn: value.checkIn, checkOut });
    setForceStep(null);
  };

  const canPrev = cursor.jy > now.jy || (cursor.jy === now.jy && cursor.jm > now.jm);
  const canNext = (() => {
    const m = monthAdd(now.jy, now.jm, maxMonthsAhead);
    return cursor.jy < m.jy || (cursor.jy === m.jy && cursor.jm < m.jm);
  })();

  const months = useMemo(() => {
    const list: JMonthInfo[] = [];
    let cur = cursor;
    for (let i = 0; i < monthsShown; i++) {
      list.push(buildMonth(cur.jy, cur.jm));
      cur = monthAdd(cur.jy, cur.jm, 1);
    }
    return list;
  }, [cursor, monthsShown]);

  const inRange = (d: string) => {
    if (!value.checkIn || !value.checkOut) return false;
    return d > value.checkIn && d < value.checkOut;
  };

  return (
    <div className={cn("w-full", className)} dir="rtl">
      {/* تب‌های ورود/خروج (مطابق جاباما) */}
      <div className="grid grid-cols-2 gap-2 mb-3">
        <button
          type="button"
          onClick={() => setForceStep("in")}
          className={cn(
            "rounded-xl border px-3 py-2 text-right transition-colors",
            step === "in" ? "border-primary bg-primary/5 ring-1 ring-primary/40" : "hover:border-primary/40"
          )}
        >
          <span className="block text-[10px] text-muted-foreground font-bold">تاریخ ورود</span>
          <span className="block text-xs font-black">{value.checkIn ? faDate(value.checkIn) : "انتخاب کنید"}</span>
        </button>
        <button
          type="button"
          onClick={() => value.checkIn && setForceStep("out")}
          className={cn(
            "rounded-xl border px-3 py-2 text-right transition-colors",
            step === "out" ? "border-primary bg-primary/5 ring-1 ring-primary/40" : "hover:border-primary/40",
            !value.checkIn && "opacity-50 cursor-not-allowed"
          )}
        >
          <span className="block text-[10px] text-muted-foreground font-bold">تاریخ خروج</span>
          <span className="block text-xs font-black">{value.checkOut ? faDate(value.checkOut) : "انتخاب کنید"}</span>
        </button>
      </div>
      {(value.checkIn || value.checkOut) && (
        <div className="mb-2 flex justify-end">
          <button type="button" onClick={() => { onChange({ checkIn: "", checkOut: "" }); setForceStep(null); }}
            className="rounded-lg px-2.5 py-1.5 text-[11px] font-bold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            پاک کردن بازه انتخابی
          </button>
        </div>
      )}

      {/* ناوبری ماه‌ها */}
      <div className="flex items-center justify-between mb-2 px-1">
        <button
          type="button"
          disabled={!canPrev}
          onClick={() => setCursor((c) => monthAdd(c.jy, c.jm, -1))}
          className="rounded-lg p-1.5 hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="ماه قبل"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <span className="text-xs font-black text-muted-foreground">
          {value.checkIn && value.checkOut
            ? `${faNum(nightsBetween(value.checkIn, value.checkOut))} شب انتخاب شده`
            : "بازه اقامت را انتخاب کنید"}
        </span>
        <button
          type="button"
          disabled={!canNext}
          onClick={() => setCursor((c) => monthAdd(c.jy, c.jm, 1))}
          className="rounded-lg p-1.5 hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="ماه بعد"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>

      {/* ماه‌ها */}
      <div className={cn("grid gap-4", monthsShown === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
        {months.map((m) => (
          <div key={`${m.jy}-${m.jm}`}>
            <div className="text-center text-xs font-black py-1.5">{m.monthName}</div>
            <div className="grid grid-cols-7 gap-0.5 mb-0.5">
              {J_WEEKDAYS.map((w, i) => (
                <div key={i} className="text-center text-[10px] text-muted-foreground py-0.5">{w}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5" role="grid" aria-label={`تقویم ${m.monthName}`}>
              {m.weeks.flat().map((d, i) => {
                if (d === null) return <span key={i} />;
                const info = nightData(d);
                const isCheckIn = d === value.checkIn;
                const isCheckOut = d === value.checkOut;
                const range = inRange(d);
                const isToday = d === today;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={info.disabled}
                    onClick={() => pick(d)}
                    className={cn(
                      "relative rounded-lg py-1 min-h-[44px] flex flex-col items-center justify-center tabular-nums transition-colors",
                      isCheckIn && "bg-primary text-primary-foreground font-black rounded-full",
                      isCheckOut && "bg-primary text-primary-foreground font-black rounded-full",
                      !isCheckIn && !isCheckOut && range && "bg-primary/12 font-bold",
                      !isCheckIn && !isCheckOut && !range && !info.disabled && "hover:bg-muted",
                      info.disabled && "opacity-35 cursor-not-allowed",
                      info.disabled && d >= today && "text-red-400 line-through decoration-1",
                      isToday && !isCheckIn && !isCheckOut && "ring-1 ring-primary/50",
                    )}
                    aria-label={`${faDate(d)}${info.price != null ? ` — ${compactFaPrice(info.price)} تومان` : ""}${info.disabled ? " — غیرفعال" : ""}`}
                    aria-pressed={isCheckIn || isCheckOut}
                  >
                    <span className="text-[13px] leading-4">{faNum(Number(d.split("-")[2]))}</span>
                    {nights && !info.disabled && info.price != null && (
                      <span className={cn("text-[9px] leading-3", isCheckIn || isCheckOut ? "opacity-80" : "text-muted-foreground")}>
                        {compactFaPrice(info.price)}
                      </span>
                    )}
                    {nights && !info.disabled && info.price == null && (
                      <span className="text-[9px] leading-3 text-emerald-600 font-bold">آزاد</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
