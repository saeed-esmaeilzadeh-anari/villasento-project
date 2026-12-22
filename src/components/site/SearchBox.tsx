"use client";

import { useQuery } from "@tanstack/react-query";
import { api, type Lookups } from "@/lib/api";
import { useSearch } from "@/lib/store";
import { navigate } from "@/lib/router";
import { RegionCombobox } from "@/components/site/RegionCombobox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TRANSACTION_TYPE_LABELS, BRAND } from "@/lib/fa";
import { Search, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";

const TTS = ["SALE", "RAHN", "RAHN_RENT", "RENT"] as const;

/** Advanced property search box (hero): transaction type + region/province/city + keyword */
export function SearchBox({ compact = false }: { compact?: boolean }) {
  const { tt, typeId, provinceId, cityId, q, regionSlug, regionName, set, reset } = useSearch();
  const { data: lookups } = useQuery({
    queryKey: ["lookups"],
    queryFn: () => api.get<Lookups>("/api/lookups"),
    staleTime: 10 * 60 * 1000,
  });

  const province = lookups?.provinces.find((p) => p.id === provinceId);

  const go = () => {
    const sp = new URLSearchParams();
    if (tt) sp.set("tt", tt);
    if (typeId) sp.set("types", typeId);
    if (regionSlug) sp.set("regions", regionSlug);
    else if (cityId) sp.set("cityId", cityId);
    else if (provinceId) sp.set("provinceId", provinceId);
    if (q) sp.set("q", q);
    navigate("/search" + (sp.toString() ? `?${sp.toString()}` : ""));
  };

  return (
    <div className={cn("vs-search-surface rounded-2xl border border-border/80 bg-card/95 shadow-xl backdrop-blur", compact ? "p-3" : "p-3.5 md:p-4")} dir="rtl">
      {/* transaction type */}
      <div className="mb-3 flex flex-nowrap gap-1.5 overflow-x-auto pb-1 scrollbar-thin" role="tablist" aria-label="نوع معامله">
        {TTS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tt === t}
            onClick={() => set({ tt: tt === t ? "" : t })}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              tt === t ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {TRANSACTION_TYPE_LABELS[t]}
          </button>
        ))}
      </div>

      <div className={cn("grid min-w-0 gap-3", compact ? "grid-cols-2 md:grid-cols-5" : "grid-cols-2 md:grid-cols-3 lg:grid-cols-5")}>
        <div className={cn("min-w-0 space-y-1.5", !compact && "col-span-2 lg:col-span-1")}>
          <label className="block w-full text-[11px] text-muted-foreground flex items-center gap-1"><MapPin className="h-3 w-3" /> منطقه / روستا</label>
          <RegionCombobox
            value={regionSlug ? { id: regionSlug, name: regionName, nameEn: regionSlug, typeLabel: "", path: "", lat: null, lng: null, geoStatus: "VERIFIED" } : null}
            onChange={(r) => set({ regionSlug: r?.nameEn ?? "", regionName: r?.name ?? "" })}
            placeholder="جاده سنتو، رضویه، چهارفصل…"
            ariaLabel="منطقه یا روستا"
            triggerSize="sm"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block w-full text-[11px] text-muted-foreground">استان</label>
          <Select
            value={provinceId || "all"}
            onValueChange={(v) => set({ provinceId: v === "all" ? "" : v, cityId: "", provinceName: lookups?.provinces.find((p) => p.id === v)?.name ?? "" })}
          >
            <SelectTrigger size="sm" className="w-full" aria-label="انتخاب استان"><SelectValue placeholder="همه استان‌ها" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">همه استان‌ها</SelectItem>
              {lookups?.provinces.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label className="block w-full text-[11px] text-muted-foreground">شهر</label>
          <Select value={cityId || "all"} onValueChange={(v) => set({ cityId: v === "all" ? "" : v, cityName: province?.cities.find((c) => c.id === v)?.name ?? "" })} disabled={!provinceId}>
            <SelectTrigger size="sm" className="w-full" aria-label="انتخاب شهر"><SelectValue placeholder={provinceId ? "همه شهرها" : "ابتدا استان"} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">همه شهرها</SelectItem>
              {province?.cities.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label className="block w-full text-[11px] text-muted-foreground">نوع ملک</label>
          <Select value={typeId || "all"} onValueChange={(v) => set({ typeId: v === "all" ? "" : v })}>
            <SelectTrigger size="sm" className="w-full" aria-label="انتخاب نوع ملک"><SelectValue placeholder="همه" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">همه</SelectItem>
              {lookups?.types.map((t) => <SelectItem key={t.key} value={t.key}>{t.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label className="block w-full text-[11px] text-muted-foreground">جستجو</label>
          <div className="flex gap-1.5">
            <Input
              placeholder="عنوان، کد آگهی…" value={q}
              onChange={(e) => set({ q: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) go();
              }}
              aria-label="عبارت جستجو"
            />
            <Button size="sm" className="px-3 shrink-0" onClick={go} aria-label="جستجو">
              <Search className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
      {!compact && (
        <p className="text-[11px] text-muted-foreground mt-2.5">
          جستجو در محدوده جاده سنتو، رضویه، ناظریه و چهارفصل · آگهی‌های ثبت‌شده در {BRAND}
        </p>
      )}
    </div>
  );
}
