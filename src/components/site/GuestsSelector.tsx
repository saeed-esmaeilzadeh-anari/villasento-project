"use client";

/**
 * انتخابگر نفرات (بزرگسال/کودک) — پاپ‌اوور استپر فارسی، قرارداد URL همان
 * پارامترهای adults/children جاباما.
 */

import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { faNum } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { Users, Minus, Plus } from "lucide-react";

export type Guests = { adults: number; children: number };

export function GuestsSelector({
  value,
  onChange,
  max = 20,
  triggerClassName,
  labelWhen = true,
}: {
  value: Guests;
  onChange: (g: Guests) => void;
  max?: number;
  triggerClassName?: string;
  labelWhen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const total = value.adults + value.children;
  const label = total > 0
    ? `${faNum(value.adults)} بزرگسال${value.children ? `، ${faNum(value.children)} کودک` : ""}`
    : "تعداد نفرات";

  const step = (k: "adults" | "children", delta: number) => {
    const next = { ...value };
    const v = Math.min(max, Math.max(k === "adults" ? 1 : 0, (next[k] || 0) + delta));
    next[k] = v;
    onChange(next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="dialog"
          className={cn(
            "flex items-center gap-2 text-sm font-bold rounded-lg px-3 py-2 hover:bg-muted/70 transition-colors w-full",
            triggerClassName
          )}
        >
          <Users className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className="truncate">{labelWhen ? label : "تعداد نفرات"}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-4" align="start" dir="rtl">
        <div className="text-sm font-black mb-3">مسافران</div>
        {(
          [
            { key: "adults" as const, title: "بزرگسال", hint: "۱۲ سال و بالاتر", min: 1 },
            { key: "children" as const, title: "کودک", hint: "۲ تا ۱۲ سال", min: 0 },
          ]
        ).map((row) => (
          <div key={row.key} className="flex items-center justify-between py-2.5 border-b last:border-0">
            <div>
              <div className="text-sm font-bold">{row.title}</div>
              <div className="text-[11px] text-muted-foreground">{row.hint}</div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => step(row.key, -1)}
                disabled={(value[row.key] || 0) <= row.min}
                className="rounded-full border h-8 w-8 grid place-items-center hover:border-primary hover:text-primary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                aria-label={`کاهش ${row.title}`}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-6 text-center text-sm font-black tabular-nums">{faNum(value[row.key] || 0)}</span>
              <button
                type="button"
                onClick={() => step(row.key, 1)}
                disabled={(value[row.key] || 0) >= max}
                className="rounded-full border h-8 w-8 grid place-items-center hover:border-primary hover:text-primary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                aria-label={`افزایش ${row.title}`}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="mt-3 w-full rounded-xl bg-primary text-primary-foreground text-sm font-black py-2.5 hover:opacity-90 transition-opacity"
        >
          تأیید
        </button>
      </PopoverContent>
    </Popover>
  );
}
