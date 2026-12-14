"use client";

import { useLayoutEffect, useRef } from "react";
import type { ChangeEvent, InputHTMLAttributes } from "react";

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function normalizeCurrencyDigits(value: string): string {
  let output = "";
  for (const char of value) {
    const persian = PERSIAN_DIGITS.indexOf(char);
    const arabic = ARABIC_DIGITS.indexOf(char);
    if (persian >= 0) output += String(persian);
    else if (arabic >= 0) output += String(arabic);
    else if (char >= "0" && char <= "9") output += char;
  }
  return output;
}

export function formatCurrencyDigits(value: string): string {
  const digits = normalizeCurrencyDigits(value);
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return grouped.replace(/[0-9]/g, (digit) => PERSIAN_DIGITS[Number(digit)]);
}

function caretAfterDigitCount(formatted: string, count: number): number {
  if (count <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (/[۰-۹]/.test(formatted[index])) seen += 1;
    if (seen >= count) return index + 1;
  }
  return formatted.length;
}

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
    const digitsBeforeCursor = normalizeCurrencyDigits(input.value.slice(0, cursor)).length;
    const digits = normalizeCurrencyDigits(input.value);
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
