"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum } from "@/lib/fa";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { BarChart3, Info, CircleCheck, CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * کارت «تحلیل قیمت شفاف» در صفحهٔ ملک — همهٔ اعداد از آگهی‌های واقعی منتشرشده؛
 * با نمونهٔ ناکافی، صادقانه «دادهٔ کافی نیست» می‌گوید و هیچ عدد جعلی نشان نمی‌دهد.
 */

type Insight = {
  ok: boolean;
  reason?: string;
  sampleSize: number;
  scopeLabel: string;
  kindLabel: string;
  ttLabel: string;
  medianPpm: number | null;
  p25Ppm: number | null;
  p75Ppm: number | null;
  thisPpm: number | null;
  position: string | null;
  windowDays: number;
  minSample?: number;
  comparables: { code: string; title: string; url: string; priceLabel: string; ppmLabel: string; sizeLabel: string }[];
  factors: { label: string; value: string; weight: "high" | "medium" | "info" }[];
};

export function PriceInsightCard({ propertyId }: { propertyId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["price-insight", propertyId],
    queryFn: () => api.get<Insight>(`/api/properties/${propertyId}/price-insight`),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  if (isLoading) {
    return (
      <section className="rounded-2xl border bg-card p-5" aria-label="تحلیل قیمت">
        <Skeleton className="h-5 w-40" />
        <div className="mt-3 space-y-2"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-3/4" /></div>
      </section>
    );
  }
  if (isError || !data) return null;

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="تحلیل قیمت شفاف">
      <div className="flex items-center gap-2">
        <BarChart3 className="h-5 w-5 text-primary" />
        <h2 className="font-black text-sm">تحلیل قیمت شفاف</h2>
        <Badge variant="outline" className="text-[10px]">{data.ttLabel} · {data.kindLabel}</Badge>
      </div>

      {!data.ok ? (
        <div className="mt-3 flex items-start gap-2 rounded-xl bg-muted/50 p-3 text-sm leading-6 text-muted-foreground">
          <CircleAlert className="mt-1 h-4 w-4 shrink-0" />
          <span>{data.reason}</span>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="میانه هر متر" value={data.medianPpm} />
            <Stat label="۲۵٪ کم‌تر" value={data.p25Ppm} />
            <Stat label="۷۵٪ بیش‌تر" value={data.p75Ppm} />
            <Stat label="نمونه‌ها" value={data.sampleSize} raw />
          </div>

          {data.position && (
            <div className={cn(
              "flex items-center gap-2 rounded-xl p-3 text-sm font-semibold",
              data.position.includes("بالاتر") ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                : data.position.includes("پایین‌تر") ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "bg-primary/10 text-primary"
            )}>
              <CircleCheck className="h-4 w-4 shrink-0" />
              {data.position}
            </div>
          )}

          <ul className="space-y-1.5">
            {data.factors.map((f) => (
              <li key={f.label} className="flex items-start gap-2 text-sm">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span><span className="font-semibold">{f.label}:</span> {f.value}</span>
              </li>
            ))}
          </ul>

          {data.comparables.length > 0 && (
            <div className="rounded-xl border p-3">
              <div className="mb-2 text-xs font-bold text-muted-foreground">نمونه‌های واقعی هم‌خوان</div>
              <ul className="divide-y text-sm">
                {data.comparables.map((c) => (
                  <li key={c.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <a href={"/#" + c.url} className="line-clamp-1 font-medium hover:underline">{c.title}</a>
                    <span className="text-xs text-muted-foreground">{c.sizeLabel}</span>
                    <span className="text-xs">{c.priceLabel}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            این تحلیل فقط از آگهی‌های واقعی منتشرشدهٔ {faNum(data.windowDays)} روز اخیر در {data.scopeLabel} ساخته می‌شود و «قیمت پیشنهادی» نیست؛ تصمیم نهایی با شماست.
          </p>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, raw }: { label: string; value: number | null; raw?: boolean }) {
  return (
    <div className="rounded-xl border p-3 text-center">
      <div className="text-sm font-bold">{value == null ? "—" : raw ? faNum(value) : faNum(value)}</div>
      <div className="mt-1 text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}
