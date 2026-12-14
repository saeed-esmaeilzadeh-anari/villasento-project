"use client";

import { useLayoutEffect, useRef } from "react";
import type { ChangeEvent, InputHTMLAttributes } from "react";

import { caretAfterDigitCount, formatCurrencyDigits, normalizeNumericDigits } from "@/lib/form-input-formatting";
type CurrencyInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (digits: string) => void;
  unitLabel?: string;
};

export function CurrencyInput({
  value,
  onValueChange,
  unitLabel = "تومان",
  className,
  ...props
}: CurrencyInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingCaretRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.value = formatCurrencyDigits(value);
    if (pendingCaretRef.current != null) {
      const caret = caretAfterDigitCount(input.value, pendingCaretRef.current);
      input.setSelectionRange(caret, caret);
      pendingCaretRef.current = null;
    }
  }, [value]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const cursor = input.selectionStart ?? input.value.length;
    const digitsBeforeCursor = normalizeNumericDigits(input.value.slice(0, cursor)).length;
    const digits = normalizeNumericDigits(input.value);
    pendingCaretRef.current = digitsBeforeCursor;
    input.value = formatCurrencyDigits(digits);
    const nextCaret = caretAfterDigitCount(input.value, digitsBeforeCursor);
    input.setSelectionRange(nextCaret, nextCaret);
    onValueChange(digits);
  };

  return (
    <div className="relative min-w-0">
      <input
        {...props}
        ref={inputRef}
        type="text"
        dir="ltr"
        inputMode="numeric"
        autoComplete="off"
        defaultValue={formatCurrencyDigits(value)}
        onChange={handleChange}
        className={`h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 pl-14 text-left text-base shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm ${className ?? ""}`}
      />
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[11px] font-medium text-muted-foreground">
        {unitLabel}
      </span>
    </div>
  );
}
