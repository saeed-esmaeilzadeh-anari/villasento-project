"use client";

import { useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { buildMonth, monthAdd, nowJalali, faDate, faNum, J_WEEKDAYS, addDaysStr } from "@/lib/fa";
import { nightsBetween } from "@/lib/staySearch";
import { toJalaali } from "jalaali-js";
import { cn } from "@/lib/utils";
import { CalendarRange, ChevronRight, ChevronLeft, X } from "lucide-react";

/**
 * Jabama-style Jalali range picker (check-in + check-out in ONE calendar):
 *  - fully Persian: month names, Saturday-first weeks, RTL, Persian digits
 *  - past dates disabled; check-out is auto-corrected to ≥ check-in + 1 night
 *    (picking the same day as check-in = a one-night stay; picking an earlier
 *    day restarts the selection from that day)
 *  - hover preview of the range while choosing check-out
 *  - the VALUE CONTRACT stays Gregorian ISO "YYYY-MM-DD" (API/DB); Jalali is
 *    only what the user sees (URL serialization happens in lib/staySearch)
 */
export function StayRangePicker({
  checkIn,
  checkOut,
  onChange,
  className,
  compact = false,
}: {
  checkIn: string; // Gregorian ISO or ""
  checkOut: string; // Gregorian ISO or ""
  onChange: (checkIn: string, checkOut: string) => void;
  className?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [cursor, setCursor] = useState(() => {
    if (checkIn) {
      const [y, m, d] = checkIn.split("-").map(Number);
      const jj = toJalaali(y, m, d);
      return { jy: jj.jy, jm: jj.jm };
    }
    return nowJalali();
  });

  const today = useMemo(() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  }, []);

  const m1 = useMemo(() => buildMonth(cursor.jy, cursor.jm, today), [cursor, today]);
  const m2Cursor = useMemo(() => monthAdd(cursor.jy, cursor.jm, 1), [cursor]);
  const m2 = useMemo(() => buildMonth(m2Cursor.jy, m2Cursor.jm, today), [m2Cursor, today]);

  const selectingOut = Boolean(checkIn) && !checkOut;
  // hover preview: while picking check-out, highlight up to the hovered day
  const previewOut = checkOut || (selectingOut && hover && hover > checkIn ? hover : "");

  const pick = (d: string) => {
    if (!checkIn || (checkIn && checkOut)) {
      // start a fresh selection
      onChange(d, "");
      return;
    }
    if (d > checkIn) {
      onChange(checkIn, d);
      setHover(null);
      setOpen(false);
      return;
    }
    if (d === checkIn) {
      // same day = one-night stay (check-out auto-correct)
      onChange(checkIn, addDaysStr(checkIn, 1));
      setHover(null);
      setOpen(false);
      return;
    }
    // earlier day → restart selection from it
    onChange(d, "");
  };

  const inRange = (d: string): boolean =>
    Boolean(checkIn && previewOut && d > checkIn && d < previewOut);

  const dayButton = (d: string | null, i: number) => {
    if (d === null) return <span key={i} />;
    const disabled = d < today;
    const isIn = d === checkIn || d === checkOut;
    const range = !isIn && inRange(d);
    return (
      <button
        key={i}
        type="button"
        disabled={disabled}
        onClick={() => pick(d)}
        onMouseEnter={() => setHover(d)}
        onMouseLeave={() => setHover((h) => (h === d ? null : h))}
        className={cn(
          "relative h-9 rounded-lg text-sm tabular-nums transition-colors",
          isIn && "bg-primary text-primary-foreground font-black",
          range && "bg-primary/10 text-primary font-bold",
          !isIn && !range && !disabled && "hover:bg-muted",
          disabled && "text-muted-foreground/40 cursor-not-allowed line-through decoration-muted-foreground/30"
        )}
        aria-pressed={isIn}
        aria-label={faDate(d, { withYear: false })}
      >
        {faNum(Number(d.split("-")[2]))}
        {d === checkIn && <span className="absolute -bottom-0.5 inset-x-2 h-0.5 rounded bg-primary-foreground/80" />}
      </button>
    );
  };

  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;
  const minMonth = nowJalali();

  const renderMonth = (m: ReturnType<typeof buildMonth>, pos: "first" | "second") => (
    <div className="min-w-0">
      <div className="flex items-center justify-between mb-2 h-8">
        {pos === "first" ? (
          <Button
            type="button" variant="ghost" size="icon" className="h-8 w-8"
            aria-label="ماه قبل"
            disabled={cursor.jy === minMonth.jy && cursor.jm === minMonth.jm}
            onClick={() => setCursor((c) => monthAdd(c.jy, c.jm, -1))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        ) : <span className="w-8" />}
        <div className="text-sm font-black">{m.monthName}</div>
        {pos === "second" ? (
          <Button
            type="button" variant="ghost" size="icon" className="h-8 w-8"
            aria-label="ماه بعد"
            onClick={() => setCursor((c) => monthAdd(c.jy, c.jm, 1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
        ) : <span className="w-8" />}
      </div>
      <div className="grid grid-cols-7 gap-0.5 mb-1">
        {J_WEEKDAYS.map((w, i) => (
          <div key={i} className="text-center text-[10px] text-muted-foreground py-1">{w}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5" role="grid" aria-label={`تقویم ${m.monthName}`}>
        {m.weeks.flat().map(dayButton)}
      </div>
    </div>
  );

  return (
    <span className={cn("inline-flex", className)}>
      <Popover
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (v) {
            setHover(null);
            if (checkIn) {
              const [y, m, d] = checkIn.split("-").map(Number);
              const jj = toJalaali(y, m, d);
              setCursor({ jy: jj.jy, jm: jj.jm });
            } else {
              setCursor(nowJalali());
            }
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className={cn(
              "justify-between gap-2 font-normal h-11 px-3",
              compact ? "w-full" : "w-full md:w-auto md:min-w-[240px]",
              !checkIn && "text-muted-foreground"
            )}
            aria-haspopup="dialog"
          >
            <span className="flex items-center gap-2 min-w-0">
              <CalendarRange className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="flex items-center gap-2 min-w-0 text-[13px]">
                <span className={cn("truncate", !checkIn && "text-muted-foreground")}>
                  {checkIn ? faDate(checkIn, { withYear: false }) : "ورود"}
                </span>
                <span className="text-border" aria-hidden>—</span>
                <span className={cn("truncate", !checkOut && "text-muted-foreground")}>
                  {checkOut ? faDate(checkOut, { withYear: false }) : "خروج"}
                </span>
              </span>
            </span>
            {nights > 0 && (
              <span className="rounded-full bg-primary/10 text-primary text-[11px] font-bold px-2 py-0.5 shrink-0">
                {faNum(nights)} شب
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[92vw] max-w-[660px] p-4" align="center" dir="rtl">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6" dir="rtl">
            {renderMonth(m1, "first")}
            <div className="hidden md:block">{renderMonth(m2, "second")}</div>
          </div>
          {/* second month on mobile via navigation only — keeps the sheet compact */}
          <div className="md:hidden mt-1 text-center text-[11px] text-muted-foreground">
            برای ماه بعد از فلش «ماه بعد» استفاده کنید
          </div>
          <div className="flex items-center justify-between mt-3 pt-3 border-t">
            <div className="text-xs font-bold text-primary">
              {nights > 0
                ? `${faNum(nights)} شب اقامت`
                : selectingOut
                  ? "روز خروج را انتخاب کنید"
                  : "روز ورود را انتخاب کنید"}
            </div>
            <div className="flex items-center gap-1">
              {(checkIn || checkOut) && (
                <Button type="button" variant="ghost" size="sm" className="h-8 text-xs text-muted-foreground"
                  onClick={() => { onChange("", ""); setOpen(false); }}>
                  <X className="h-3.5 w-3.5" /> پاک کردن
                </Button>
              )}
              <Button type="button" size="sm" className="h-8 text-xs font-bold"
                disabled={!checkIn}
                onClick={() => { setOpen(false); }}>
                تأیید
              </Button>
            </div>
          </div>
          <p className="mt-2 text-[10px] text-muted-foreground">
            حداقل یک شب · تاریخ‌ها بر پایه تقویم هجری شمسی
          </p>
        </PopoverContent>
      </Popover>
    </span>
  );
}
