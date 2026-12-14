"use client";

import { useEffect, useRef } from "react";
import { faNum } from "@/lib/fa";

import { isValidTime24Hour, normalizeTimeInput, toPersianDigits } from "@/lib/form-input-formatting";
type PersianTimePickerProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  id?: string;
};

export function PersianTimePicker({ value, onChange, label, disabled, id }: PersianTimePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const safeValue = isValidTime24Hour(value) ? value : "14:00";
  const [hour, minute] = safeValue.split(":");

  useEffect(() => {
    if (inputRef.current) inputRef.current.value = toPersianDigits(safeValue);
  }, [safeValue]);

  const commit = (nextHour: string, nextMinute: string) => {
    const next = `${nextHour.padStart(2, "0")}:${nextMinute.padStart(2, "0")}`;
    onChange(next);
    if (inputRef.current) inputRef.current.value = toPersianDigits(next);
  };

  const handleManualChange = (raw: string) => {
    const normalized = normalizeTimeInput(raw);
    if (inputRef.current) inputRef.current.value = toPersianDigits(normalized);
    if (isValidTime24Hour(normalized)) onChange(normalized);
  };

  const minuteOptions = minute === "00" || minute === "30"
    ? ["00", "30"]
    : ["00", "30", minute].sort((a, b) => Number(a) - Number(b));

  return (
    <div className="space-y-2" dir="rtl">
      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1">
          <span className="text-[10px] font-medium text-muted-foreground">ساعت (۲۴ ساعته)</span>
          <select
            aria-label={label + "، ساعت"}
            value={hour}
            disabled={disabled}
            onChange={(event) => commit(event.target.value, minute)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-center text-sm font-bold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            {Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0")).map((item) => (
              <option key={item} value={item}>{faNum(item)}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-medium text-muted-foreground">دقیقه (گام ۳۰ دقیقه)</span>
          <select
            aria-label={label + "، دقیقه"}
            value={minute}
            disabled={disabled}
            onChange={(event) => commit(hour, event.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-center text-sm font-bold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            {minuteOptions.map((item) => (
              <option key={item} value={item}>{faNum(item)}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-[10px] text-muted-foreground">یا ورود دستی ساعت (HH:mm)</span>
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          dir="ltr"
          autoComplete="off"
          defaultValue={toPersianDigits(safeValue)}
          disabled={disabled}
          aria-label={label + "، ورود دستی"}
          placeholder="۱۴:۰۰"
          maxLength={5}
          onChange={(event) => handleManualChange(event.currentTarget.value)}
          onBlur={() => {
            if (inputRef.current) inputRef.current.value = faNum(isValidTime24Hour(value) ? value : safeValue);
          }}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-center text-sm font-bold tracking-wider outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
        />
      </label>
      <p className="text-[10px] text-muted-foreground">مقدار ذخیره‌شده با اعداد انگلیسی و قالب ۲۴ ساعته است: <b dir="ltr">{toPersianDigits(safeValue)}</b></p>
    </div>
  );
}
