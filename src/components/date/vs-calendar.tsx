"use client";

/**
 * VsDatePicker — تاریخ‌فهم یکپارچه ویلاسنتو بر پایه React Multi Date Picker.
 *
 * این کامپوننت تنها نقطه اتصال پروژه به موتور تقویم react-multi-date-picker است
 * (فاز ۳ استانداردسازی UI). همه Pickerهای عمومی پروژه (JalaliDatePicker و
 * ui/calendar) روی همین لایه سوار می‌شوند تا تقویم عمومی موازی وجود نداشته باشد.
 *
 * قرارداد مقادیر: همیشه Gregorian ISO «YYYY-MM-DD» — همان قرارداد دیتابیس/API.
 * تبدیل شمسی↔میلادی مرکزگرا در همین فایل انجام می‌شود؛ فقط نویسه تاریخ (بدون
 * ساعت) جابه‌جا می‌شود تا هیچ شیفت تایم‌زونی و خطای یک‌روزه رخ ندهد. رشته‌های
 * ISO هرگز مستقیم به RMDP داده نمی‌شوند (باعث تفسیر شمسی می‌شوند) — همیشه
 * DateObject میلادی ساخته و به تقویم نمایشی convert می‌شود.
 *
 * ویژگی‌ها:
 *  - mode="fa": تقویم شمسی + نام ماه‌های فارسی + اعداد فارسی + RTL (از locale رسمی persian_fa)
 *  - mode="en": تقویم میلادی + انگلیسی (برای رابط‌های انگلیسی)
 *  - selection: single (پیش‌فرض) | range | multiple
 *  - محدودیت min/max با ISO، تریگر کاملاً سفارشی (renderTrigger) روی trigger واقعی RMDP
 *  - استایل هماهنگ با توکن‌های shadcn در globals.css (کلاس vs-rmdp) —
 *    روشن/تاریک و پالت کاربر به‌صورت خودکار
 *  - ناوبری ماه/سال و پیمایش کلید‌نامه‌ای (جهت‌ها) از خود RMDP — دسترس‌پذیری بهتر از گرید دستی قبلی
 */

import { useMemo, type ReactNode } from "react";
import DatePicker from "react-multi-date-picker";
import DateObject from "react-date-object";
import persian from "react-date-object/calendars/persian";
import gregorian from "react-date-object/calendars/gregorian";
import persian_fa from "react-date-object/locales/persian_fa";
import gregorian_en from "react-date-object/locales/gregorian_en";
import { cn } from "@/lib/utils";

/** DateObject (هر تقویمی) → ISO میلادی «YYYY-MM-DD» — مرکز تبدیل پروژه */
export function vsToISO(date: DateObject): string {
  return date.convert(gregorian, gregorian_en).format("YYYY-MM-DD");
}

/** ISO میلادی → DateObject با تقویم نمایشی (شمسی برای fa) — بدون ساعت/تایم‌زون */
function isoToDisplay(iso: string, isFa: boolean): DateObject {
  const base = new DateObject({ date: iso }); // همیشه میلادی تفسیر می‌شود
  return isFa ? base.convert(persian, persian_fa) : base;
}

export function VsDatePicker({
  mode = "fa",
  selection = "single",
  value,
  rangeValue,
  multipleValue,
  onChange,
  onRangeChange,
  onMultipleChange,
  min,
  max,
  numberOfMonths = 1,
  weekDays,
  placeholder,
  disabled = false,
  renderTrigger,
  className,
  containerClassName,
  id,
}: {
  /** fa = شمسی/فارسی/RTL، en = میلادی/انگلیسی */
  mode?: "fa" | "en";
  /** تکی (پیش‌فرض) | بازه | چندتایی — همه بومی RMDP */
  selection?: "single" | "range" | "multiple";
  /** ISO میلادی «YYYY-MM-DD» یا رشته خالی — فقط selection="single" */
  value?: string;
  /** بازه ISO — فقط selection="range" */
  rangeValue?: { from: string; to: string };
  /** آرایه ISO — فقط selection="multiple" */
  multipleValue?: string[];
  /** ISO میلادی برمی‌گرداند — برای single */
  onChange?: (iso: string) => void;
  /** بازه ISO برمی‌گرداند — برای range */
  onRangeChange?: (range: { from: string; to: string }) => void;
  /** آرایه ISO برمی‌گرداند — برای multiple */
  onMultipleChange?: (isos: string[]) => void;
  /** ISO میلادی — روزهای قبل غیرفعال می‌شوند */
  min?: string;
  /** ISO میلادی — روزهای بعد غیرفعال می‌شوند */
  max?: string;
  numberOfMonths?: number;
  /** برچسب روزهای هفته — پیش‌فرض از locale (شنبه‌شروع فارسی) */
  weekDays?: string[];
  placeholder?: string;
  disabled?: boolean;
  /** تریگر سفارشی — بازگرداندن المان قابل‌کلیک؛ بدون آن input استاندارد RMDP رندر می‌شود */
  renderTrigger?: (displayValue: string, openCalendar: () => void) => ReactNode;
  className?: string;
  containerClassName?: string;
  id?: string;
}) {
  const isFa = mode === "fa";
  // single: کنترل‌شده (پیش‌فرض از props)؛ range/multiple: uncontrolled —
  // RMDP در حالت کنترل‌شده با multiple رفتار ناسازگار دارد و رویدادها را
  // به‌صورت آبجکت تکی می‌فرستد؛ uncontrolled آرایه کامل می‌دهد.
  const valueDate = useMemo(
    () => (selection === "single" && value ? isoToDisplay(value, isFa) : undefined),
    [selection, value, isFa],
  );
  const rangeDates = useMemo(() => {
    if (selection !== "range" || !rangeValue) return undefined;
    const list: DateObject[] = [];
    if (rangeValue.from) list.push(isoToDisplay(rangeValue.from, isFa));
    if (rangeValue.to) list.push(isoToDisplay(rangeValue.to, isFa));
    return list.length ? list : undefined;
  }, [selection, rangeValue, isFa]);
  const multipleDates = useMemo(() => {
    if (selection !== "multiple" || !multipleValue?.length) return undefined;
    const list = multipleValue.filter(Boolean).map((iso) => isoToDisplay(iso, isFa));
    return list.length ? list : undefined;
  }, [selection, multipleValue, isFa]);
  const minDate = useMemo(() => (min ? isoToDisplay(min, isFa) : undefined), [min, isFa]);
  const maxDate = useMemo(() => (max ? isoToDisplay(max, isFa) : undefined), [max, isFa]);

  const displayValue =
    selection === "single" ? (value ?? "")
      : selection === "range" ? [rangeValue?.from, rangeValue?.to].filter(Boolean).join(" — ")
        : (multipleValue?.filter(Boolean).length ?? 0) > 0
          ? `${multipleValue?.filter(Boolean).length} تاریخ`
          : "";

  return (
    <DatePicker
      id={id}
      calendar={isFa ? persian : gregorian}
      locale={isFa ? persian_fa : gregorian_en}
      weekDays={weekDays}
      value={(valueDate ?? rangeDates ?? multipleDates) as never}
      range={selection === "range"}
      multiple={selection === "multiple"}
      minDate={minDate}
      maxDate={maxDate}
      numberOfMonths={numberOfMonths}
      disabled={disabled}
      containerClassName={cn("vs-rmdp-container", containerClassName)}
      className={cn("vs-rmdp", className)}
      placeholder={placeholder}
      editable={false}
      render={(formattedValue: string, openCalendar: () => void) =>
        renderTrigger ? (
          renderTrigger(displayValue, openCalendar)
        ) : (
          <button
            type="button"
            id={id}
            onClick={openCalendar}
            className={cn(
              "inline-flex h-10 w-full items-center justify-between gap-2 rounded-xl border bg-card px-3 text-sm transition-colors hover:border-primary/40",
              !displayValue && "text-muted-foreground",
            )}
            aria-haspopup="dialog"
          >
            <span className="truncate">{displayValue || placeholder || (isFa ? "انتخاب تاریخ" : "Select date")}</span>
          </button>
        )
      }
      onChange={(d: unknown) => {
        if (selection === "single") {
          const obj = d as DateObject | null;
          onChange?.(obj ? vsToISO(obj) : "");
          return;
        }
        const list = (Array.isArray(d) ? d : d ? [d] : []) as DateObject[];
        if (selection === "range") {
          onRangeChange?.({
            from: list[0] ? vsToISO(list[0]) : "",
            to: list[1] ? vsToISO(list[1]) : "",
          });
          return;
        }
        onMultipleChange?.(list.map((obj) => vsToISO(obj)));
      }}
    />
  );
}
