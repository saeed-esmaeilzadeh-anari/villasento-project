"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { ChevronDown, MapPin, Loader2, AlertTriangle, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

export type RegionOption = {
  id: string;
  name: string;
  nameEn: string;
  typeLabel: string;
  path: string;
  lat: number | null;
  lng: number | null;
  geoStatus: string;
  /** optional legacy City link — keeps old city filters matching */
  legacyCityId?: string | null;
};

/**
 * جستجوی منطقه از دیتابیس واقعی (نام فارسی، لاتین و نام‌های جایگزین).
 * Popover از Radix Portal استفاده می‌کند و MapView با isolation: isolate
 * stacking context نقشه را محبوس می‌کند؛ بنابراین این منو همیشه روی نقشه
 * رندر می‌شود و بریده نمی‌شود.
 */
export function RegionCombobox({
  value,
  onChange,
  placeholder = "انتخاب منطقه…",
  ariaLabel,
  className,
  disabled,
  allowUnverified = true,
  emptyHint,
  triggerSize = "default",
  provinceId,
  cityId,
  parentId,
  type,
  excludeType,
}: {
  value: RegionOption | null;
  onChange: (r: RegionOption | null) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  /** when false, regions with UNVERIFIED position are visually muted and rejected */
  allowUnverified?: boolean;
  emptyHint?: string;
  triggerSize?: "sm" | "default";
  provinceId?: string;
  cityId?: string;
  parentId?: string;
  type?: string | string[];
  /** Exclude structural levels while returning every other local region type. */
  excludeType?: string | string[];
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  // Normalize array props into a stable primitive key. Callers commonly pass
  // inline type arrays; using the array identity as a memo dependency would
  // otherwise create a new query key on every render.
  const normalizedTypeKey = (Array.isArray(type) ? type : type ? [type] : [])
    .map((item) => item.toUpperCase())
    .sort()
    .join(",");
  const normalizedExcludeTypeKey = (Array.isArray(excludeType) ? excludeType : excludeType ? [excludeType] : [])
    .map((item) => item.toUpperCase())
    .sort()
    .join(",");
  const hasScope = Boolean(provinceId || cityId || parentId || normalizedTypeKey || normalizedExcludeTypeKey);
  const searchParams = useMemo(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (provinceId) params.set("provinceId", provinceId);
    if (cityId) params.set("cityId", cityId);
    if (parentId) params.set("parentId", parentId);
    if (normalizedTypeKey) params.set("type", normalizedTypeKey);
    if (normalizedExcludeTypeKey) params.set("excludeType", normalizedExcludeTypeKey);
    return params.toString();
  }, [q, provinceId, cityId, parentId, normalizedTypeKey, normalizedExcludeTypeKey]);

  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ["regions-search", searchParams],
    queryFn: () => api.get<{ items: RegionOption[] }>(`/api/regions?${searchParams}`),
    enabled: open && (q.trim().length >= 2 || hasScope),
    staleTime: 60 * 1000,
    retry: 1,
  });

  const items = useMemo(() => data?.items ?? [], [data]);


  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o && !q && value) setQ(value.name); }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          size={triggerSize}
          className={cn("w-full justify-between font-normal h-9", className)}
        >
          <span className="flex items-center gap-1.5 truncate text-sm">
            <MapPin className="h-3.5 w-3.5 text-primary shrink-0" />
            {value ? (
              <span className="truncate">
                {value.name}
                {value.geoStatus === "UNVERIFIED" && <span className="text-[9px] text-amber-700 bg-amber-100 rounded px-1 mr-1.5">نیازمند بررسی</span>}
              </span>
            ) : (
              <span className="text-muted-foreground truncate">{placeholder}</span>
            )}
          </span>
          <ChevronDown className="h-4 w-4 opacity-50 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="z-[110] w-[min(92vw,320px)] max-w-[92vw] p-0" align="start" sideOffset={4}>
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="نام منطقه را بنویسید… (نام‌های جایگزین هم جستجو می‌شود)"
            value={q}
            onValueChange={setQ}
            className="text-xs"
          />
          <CommandList className="max-h-64">
            {isFetching && (
              <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> در حال جستجو…
              </div>
            )}
            {isError && (
              <div role="alert" className="flex flex-col gap-2 px-3 py-3 text-xs text-destructive">
                <span>دریافت مناطق از سرور ناموفق بود. اتصال را بررسی کنید.</span>
                <Button type="button" size="sm" variant="outline" className="w-full" onClick={() => void refetch()} disabled={isFetching}>
                  {isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} تلاش مجدد
                </Button>
              </div>
            )}
            {!isFetching && !isError && (q.trim().length >= 2 || hasScope) && items.length === 0 && (
              <CommandEmpty>{emptyHint ?? "منطقه‌ای با این نام در اطلاعات واقعی سامانه یافت نشد."}</CommandEmpty>
            )}
            {!isFetching && !isError && q.trim().length < 2 && !hasScope && (
              <div className="px-3 py-2.5 text-[11px] text-muted-foreground leading-5">
                حداقل ۲ نویسه بنویسید تا مناطق فعال دیتابیس جستجو شوند — مثلاً «رضویه»، «سنتو» یا «چهارفصل».
              </div>
            )}
            {items.length > 0 && (
              <CommandGroup>
                {items.map((r) => (
                  <CommandItem
                    key={r.id}
                    value={r.id}
                    onSelect={() => {
                      if (!allowUnverified && r.geoStatus !== "VERIFIED") return;
                      onChange(r);
                      setOpen(false);
                    }}
                    className={cn("text-sm", !allowUnverified && r.geoStatus !== "VERIFIED" && "opacity-50")}
                  >
                    <div className="flex flex-col gap-0.5 w-full">
                      <span className="flex items-center gap-1.5 font-bold">
                        {r.name}
                        <span className="text-[10px] font-medium text-muted-foreground">{r.typeLabel}</span>
                        {r.geoStatus === "UNVERIFIED" && (
                          <span className="text-[9px] text-amber-800 bg-amber-100 rounded px-1 flex items-center gap-0.5">
                            <AlertTriangle className="h-2.5 w-2.5" /> نیازمند بررسی
                          </span>
                        )}
                      </span>
                      {r.path && <span className="text-[10px] text-muted-foreground">{r.path}</span>}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
