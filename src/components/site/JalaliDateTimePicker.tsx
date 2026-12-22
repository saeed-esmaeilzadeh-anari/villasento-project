"use client";

import { useMemo, useState } from "react";
import { JalaliDatePicker } from "@/components/site/JalaliDatePicker";
import { PersianTimePicker } from "@/components/site/PersianTimePicker";
import { cn } from "@/lib/utils";

function localDateKey(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function localTimeKey(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * Persian date + 24-hour time picker.
 *
 * UI: Jalali calendar and Persian digits.
 * Contract: emits a timezone-aware ISO timestamp so the server parses the
 * selected local wall-clock time consistently instead of interpreting a
 * timezone-less datetime-local string in the server's timezone.
 */
export function JalaliDateTimePicker({
  value,
  onChange,
  minDate,
  maxDate,
  label = "تاریخ و ساعت",
  placeholder = "انتخاب تاریخ",
  className,
  id,
  disabled = false,
}: {
  value: string;
  onChange: (isoDateTime: string) => void;
  minDate?: string;
  maxDate?: string;
  label?: string;
  placeholder?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
}) {
  const parsed = useMemo(() => {
    if (!value) return null;
    const result = new Date(value);
    return Number.isNaN(result.getTime()) ? null : result;
  }, [value]);

  const selectedDate = parsed ? localDateKey(parsed) : "";
  const [draftTime, setDraftTime] = useState("14:00");
  const selectedTime = parsed ? localTimeKey(parsed) : draftTime;

  const commit = (date: string, time: string) => {
    if (!date) {
      onChange("");
      return;
    }
    const candidate = new Date(`${date}T${time}:00`);
    if (!Number.isNaN(candidate.getTime())) onChange(candidate.toISOString());
  };

  const handleDateChange = (nextDate: string) => {
    commit(nextDate, selectedTime);
  };

  const handleTimeChange = (nextTime: string) => {
    setDraftTime(nextTime);
    if (selectedDate) commit(selectedDate, nextTime);
  };

  return (
    <div className={cn("grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2", className)} dir="rtl">
      <div className="min-w-0 space-y-1.5">
        <span className="block text-xs font-medium text-muted-foreground">{label} (تقویم شمسی)</span>
        <JalaliDatePicker
          id={id}
          value={selectedDate}
          onChange={handleDateChange}
          min={minDate}
          max={maxDate}
          placeholder={placeholder}
          className="w-full"
          buttonClassName="h-10"
        />
      </div>
      <div className="min-w-0 space-y-1.5">
        <span className="block text-xs font-medium text-muted-foreground">ساعت (۲۴ ساعته)</span>
        <PersianTimePicker
          id={id ? `${id}-time` : undefined}
          value={selectedTime}
          onChange={handleTimeChange}
          label={label}
          disabled={disabled}
        />
      </div>
    </div>
  );
}
