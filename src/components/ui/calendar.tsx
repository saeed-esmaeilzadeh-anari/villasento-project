"use client"

/**
 * shadcn Calendar slot — بازنویسی‌شده روی موتور یکپارچه ویلاسنتو.
 *
 * نسخه قبلی این فایل react-day-picker را wrap می‌کرد؛ چون هیچ call-siteای
 * نداشت و دو موتور تقویم موازی ایجاد می‌کرد، در جریان استانداردسازی UI
 * (فاز ۳) موتور آن به `VsDatePicker` (React Multi Date Picker) تغییر کرد و
 * وابستگی react-day-picker حذف شد.
 *
 * قرارداد: مقادیر Gregorian ISO «YYYY-MM-DD» (هماهنگ با دیتابیس/API)؛
 * نمایش شمسی/فارسی/RTL به‌صورت پیش‌فرض و میلادی با `lang="en"`.
 */

import * as React from "react"
import { VsDatePicker } from "@/components/date/vs-calendar"
import { cn } from "@/lib/utils"

export type CalendarProps = {
  className?: string
  /** single | range | multiple — پیش‌فرض single */
  mode?: "single" | "range" | "multiple"
  /** ISO میلادی (single) یا آرایه ISO (multiple) */
  selected?: string | string[]
  /** ISO میلادی — برای range mode */
  rangeSelected?: { from: string; to: string }
  onSelect?: (iso: string) => void
  onRangeSelect?: (range: { from: string; to: string }) => void
  onMultipleSelect?: (isos: string[]) => void
  /** ISO میلادی */
  min?: string
  max?: string
  numberOfMonths?: number
  /** fa = شمسی/فارسی (پیش‌فرض)، en = میلادی/انگلیسی */
  lang?: "fa" | "en"
  /** برچسب روزهای هفته (شنبه‌شروع) */
  weekDays?: string[]
  placeholder?: string
  /** سازگاری امضا با اسلات قدیمی shadcn — در موتور یکپارچه بی‌اثر */
  showOutsideDays?: boolean
  captionLayout?: string
  buttonVariant?: string
}

function Calendar({
  className,
  mode = "single",
  selected,
  rangeSelected,
  onSelect,
  onRangeSelect,
  onMultipleSelect,
  min,
  max,
  numberOfMonths = 1,
  lang = "fa",
  weekDays,
  placeholder,
  showOutsideDays: _showOutsideDays,
  captionLayout: _captionLayout,
  buttonVariant: _buttonVariant,
}: CalendarProps) {
  void _showOutsideDays
  void _captionLayout
  void _buttonVariant

  return (
    <div className={cn("inline-block", className)}>
      <VsDatePicker
        mode={lang}
        selection={mode}
        value={mode === "single" && typeof selected === "string" ? selected : undefined}
        rangeValue={mode === "range" ? rangeSelected : undefined}
        multipleValue={mode === "multiple" && Array.isArray(selected) ? selected : undefined}
        onChange={onSelect}
        onRangeChange={onRangeSelect}
        onMultipleChange={onMultipleSelect}
        min={min}
        max={max}
        numberOfMonths={mode === "range" ? Math.max(2, numberOfMonths) : numberOfMonths}
        weekDays={weekDays}
        placeholder={placeholder}
      />
    </div>
  )
}

Calendar.displayName = "Calendar"

export { Calendar }
