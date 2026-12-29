"use client";

/**
 * کارت اقامتگاه در نتایج جستجو — سبک جاباما اما با زبانی بصری ویلاسنتو.
 * hover کارت ⇄ مارکر نقشه (onHover)؛ کلیک → صفحه واقعی /stay/{slug}.
 */

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/store";
import { useFavoriteItems } from "@/lib/favorites";
import { faNum, money, compactFaPrice } from "@/lib/fa";
import { effectiveNightly, stayDiscountPct, stayCapacityLine } from "@/lib/stayJajiga";
import { SmartImage } from "@/components/site/SmartImage";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Heart, Share2, Star, MapPin, Zap, BedDouble, Bath, Users, Ruler } from "lucide-react";
import type { StayCardT } from "@/lib/api";

/** منطق مشترک علاقه‌مندی/اشتراک‌گذاری کارت (کارت افقی و کارت شبکه‌ای) */
function useStayCardActions(p: StayCardT, href: string) {
  const { me, openAuth } = useAuth();
  const qc = useQueryClient();
  const favoritesQuery = useFavoriteItems();
  const [fav, setFav] = useState<boolean | null>(null);
  const [favBusy, setFavBusy] = useState(false);
  const isFav = fav ?? Boolean(favoritesQuery.data?.some((item) => item.id === p.id));

  const toggleFavorite = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!me) { openAuth("برای افزودن به علاقه‌مندی‌ها وارد حساب شوید"); return; }
    if (favBusy) return;
    setFavBusy(true);
    setFav(!isFav); // optimistic
    try {
      const res = await api.post<{ favorited: boolean }>("/api/favorites", { propertyId: p.id });
      setFav(res.favorited);
      void qc.invalidateQueries({ queryKey: ["favorites"] });
      toast.success(res.favorited ? "به علاقه‌مندی‌ها اضافه شد" : "از علاقه‌مندی‌ها حذف شد", { duration: 1500 });
    } catch (err) {
      setFav(isFav);
      toast.error((err as Error).message);
    } finally {
      setFavBusy(false);
    }
  };

  const share = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const url = `${window.location.origin}${href}`;
    try {
      if (navigator.share) await navigator.share({ title: p.title, url });
      else { await navigator.clipboard.writeText(url); toast.success("لینک اقامتگاه کپی شد", { duration: 1500 }); }
    } catch { /* cancelled */ }
  };

  return { isFav, favBusy, toggleFavorite, share };
}

export function StayCard({
  p,
  className,
  onHover,
  selected,
  compact = false,
}: {
  p: StayCardT;
  className?: string;
  onHover?: (id: string | null) => void;
  selected?: boolean;
  compact?: boolean;
}) {
  const href = `/stay/${encodeURIComponent(p.slug || p.id)}`;
  const { isFav, favBusy, toggleFavorite, share } = useStayCardActions(p, href);

  const nightlyFrom = p.basePrice;

  return (
    <article
      onMouseEnter={() => onHover?.(p.id)}
      onMouseLeave={() => onHover?.(null)}
      onFocusCapture={() => onHover?.(p.id)}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) onHover?.(null);
      }}
      onTouchStart={() => onHover?.(p.id)}
      className={cn(
        "vs-stay-card group relative rounded-2xl border bg-card overflow-hidden card-hover flex",
        selected && "border-primary ring-2 ring-primary/25",
        className
      )}
      aria-label={`اقامتگاه ${p.title}`}
    >
      <Link href={href} prefetch={false} className="absolute inset-0 z-[1]" aria-label={`مشاهده اقامتگاه ${p.title}`}>
        <span className="sr-only">مشاهده جزئیات {p.title}</span>
      </Link>

      {/* تصویر */}
      <div className={cn("relative shrink-0 overflow-hidden bg-muted", compact ? "w-32" : "w-36 sm:w-44")}>
        <SmartImage
          src={p.image}
          alt={`${p.title} — ${p.locationLabel}`}
          eager={false}
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          fallbackLabel={p.typeLabel}
        />
        {p.imageCount > 1 && (
          <span className="absolute bottom-1.5 right-1.5 z-[2] rounded-full bg-black/55 backdrop-blur text-white text-[10px] px-2 py-0.5 pointer-events-none">
            {faNum(p.imageCount)} تصویر
          </span>
        )}
      </div>

      {/* بدنه */}
      <div className="flex-1 min-w-0 p-3 flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <MapPin className="h-3 w-3 shrink-0" />
              <span className="truncate">{p.locationLabel}{p.city && p.city !== p.locationLabel ? `، ${p.city}` : ""}</span>
            </div>
            <h3 className="font-black text-[13px] leading-6 line-clamp-1 group-hover:text-primary transition-colors">{p.title}</h3>
          </div>
          {p.ratingAvg > 0 && (
            <span className="shrink-0 flex items-center gap-1 rounded-lg bg-muted px-1.5 py-0.5 text-[11px] font-black">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              {faNum(Math.round(p.ratingAvg * 10) / 10)}
              {p.reviewCount > 0 && <span className="text-muted-foreground font-bold">({faNum(p.reviewCount)})</span>}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><Users className="h-3 w-3" /> تا {faNum(p.capacity)} نفر</span>
          <span className="flex items-center gap-1"><BedDouble className="h-3 w-3" /> {faNum(p.bedrooms)} خواب</span>
          <span className="flex items-center gap-1"><Bath className="h-3 w-3" /> {faNum(p.bathrooms)} سرویس</span>
        </div>

        <div className="flex flex-wrap gap-1.5 mt-auto">
          {p.instantBooking && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black px-2 py-0.5">
              <Zap className="h-3 w-3" /> رزرو فوری
            </span>
          )}
          {p.isFeatured && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-black px-2 py-0.5">
              <Star className="h-3 w-3 fill-current" /> ویژه
            </span>
          )}
          {p.amenities.slice(0, 2).map((a) => (
            <span key={a.key} className="rounded-full bg-muted text-muted-foreground text-[10px] font-bold px-2 py-0.5 line-clamp-1 max-w-[90px]">
              {a.name}
            </span>
          ))}
        </div>

        <div className="flex items-end justify-between gap-2 pt-1">
          {p.stay && p.stay.nights > 0 ? (
            <div className="leading-5">
              <span className="text-[10px] text-muted-foreground">{faNum(p.stay.nights)} شب × </span>
              <span className="font-black text-primary text-sm">{money(Math.round(p.stay.baseAmount / p.stay.nights))}</span>
              <div className="text-[10px] text-muted-foreground">
                مجموع: <b className="text-foreground">{money(p.stay.totalAmount)}</b> تومان
                {p.stay.cleaningFee > 0 && <span> (شامل هزینه پاک‌سازی)</span>}
              </div>
            </div>
          ) : (
            <div className="leading-5">
              <span className="text-[10px] text-muted-foreground">شبی از </span>
              <span className="font-black text-primary text-sm">{money(nightlyFrom)}</span>
              <span className="text-[10px] text-muted-foreground"> تومان</span>
            </div>
          )}
          <div className="flex items-center gap-1 z-[2]">
            <button
              onClick={toggleFavorite}
              disabled={favBusy}
              aria-label={isFav ? "حذف از علاقه‌مندی‌ها" : "افزودن به علاقه‌مندی‌ها"}
              aria-pressed={isFav}
              className={cn("rounded-full p-1.5 backdrop-blur transition-all active:scale-90", isFav ? "bg-red-500 text-white" : "bg-muted text-foreground hover:text-red-500")}
            >
              <Heart className={cn("h-3.5 w-3.5", isFav && "fill-current")} />
            </button>
            <button
              onClick={share}
              aria-label="اشتراک‌گذاری اقامتگاه"
              className="rounded-full p-1.5 bg-muted backdrop-blur text-foreground hover:text-primary transition-all active:scale-90"
            >
              <Share2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

/** برچسب فشرده قیمت برای جای‌های کوچک (بخش مشابه‌ها) */
export function StayCardSkeleton() {
  return (
    <article className="rounded-2xl border bg-card overflow-hidden flex animate-pulse">
      <div className="w-36 sm:w-44 shrink-0 bg-muted min-h-44" />
      <div className="flex-1 min-w-0 p-3 space-y-3">
        <div className="h-3 w-24 rounded bg-muted" />
        <div className="h-4 w-3/4 rounded bg-muted" />
        <div className="h-3 w-1/2 rounded bg-muted" />
        <div className="flex gap-2">
          <div className="h-5 w-16 rounded-full bg-muted" />
          <div className="h-5 w-16 rounded-full bg-muted" />
        </div>
        <div className="h-4 w-32 rounded bg-muted" />
      </div>
    </article>
  );
}

export function StayPriceTag({ price }: { price: number }) {
  return (
    <span className="font-black text-primary text-xs">
      <span className="text-[9px] text-muted-foreground font-bold">شبی از </span>
      {compactFaPrice(price)} تومان
    </span>
  );
}

// ───────────────────────── کارت شبکه‌ای (سبک ججیگا) ─────────────────────────

/**
 * کارت عمودی نتایج «اجاره روزانه ویلا» — دقیقاً مثل jajiga.com/s/cottage:
 * تصویر ۴:۳ در بالا (قلب + اشتراک‌گذاری سمت چپ، نشان‌ها سمت راست، شمارنده
 * تصاویر پایین)، بدنه در پایین (عنوان، «مکان: …» + امتیاز، خط ظرفیت
 * «N مهمان | N اتاق | N سرویس بهداشتی»، «هر شب از … تومان» با قیمت خط‌خورده).
 * نشان‌های روی تصویر فقط از داده واقعی می‌آیند: «ویژه»، «رزرو فوری» و درصد
 * تخفیف واقعی (وقتی تاریخ انتخاب شده و میانگین شب تقویم میزبان کمتر از پایه است).
 */
export function StayCardGrid({
  p,
  className,
  onHover,
  selected,
}: {
  p: StayCardT;
  className?: string;
  onHover?: (id: string | null) => void;
  selected?: boolean;
}) {
  const href = `/stay/${encodeURIComponent(p.slug || p.id)}`;
  const { isFav, favBusy, toggleFavorite, share } = useStayCardActions(p, href);
  const nightly = effectiveNightly(p);
  const pct = stayDiscountPct(p);

  return (
    <article
      onMouseEnter={() => onHover?.(p.id)}
      onMouseLeave={() => onHover?.(null)}
      onFocusCapture={() => onHover?.(p.id)}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) onHover?.(null);
      }}
      onTouchStart={() => onHover?.(p.id)}
      className={cn(
        "vs-stay-card group relative rounded-2xl border bg-card overflow-hidden card-hover flex flex-col",
        selected && "border-primary ring-2 ring-primary/25",
        className
      )}
      aria-label={`اقامتگاه ${p.title}`}
    >
      <Link href={href} prefetch={false} className="absolute inset-0 z-[1]" aria-label={`مشاهده اقامتگاه ${p.title}`}>
        <span className="sr-only">مشاهده جزئیات {p.title}</span>
      </Link>

      {/* تصویر ۴:۳ */}
      <div className="relative aspect-[4/3] overflow-hidden bg-muted">
        <SmartImage
          src={p.image}
          alt={`${p.title} — ${p.locationLabel}`}
          eager={false}
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          fallbackLabel={p.typeLabel}
        />

        {/* قلب + اشتراک‌گذاری (سمت چپ تصویر — مثل ججیگا) */}
        <div className="absolute top-2 left-2 z-[2] flex items-center gap-1.5">
          <button
            onClick={toggleFavorite}
            disabled={favBusy}
            aria-label={isFav ? "حذف از علاقه‌مندی‌ها" : "افزودن به علاقه‌مندی‌ها"}
            aria-pressed={isFav}
            className={cn(
              "grid h-8 w-8 place-items-center rounded-full bg-white/95 shadow-md backdrop-blur transition-all active:scale-90",
              isFav ? "text-red-500" : "text-foreground hover:text-red-500"
            )}
          >
            <Heart className={cn("h-4 w-4", isFav && "fill-current")} />
          </button>
          <button
            onClick={share}
            aria-label="اشتراک‌گذاری اقامتگاه"
            className="grid h-8 w-8 place-items-center rounded-full bg-white/95 text-foreground shadow-md backdrop-blur transition-all hover:text-primary active:scale-90"
          >
            <Share2 className="h-4 w-4" />
          </button>
        </div>

        {/* نشان‌های سمت راست تصویر (فقط داده واقعی) */}
        <div className="absolute top-2 right-2 z-[2] flex flex-col items-end gap-1.5">
          {pct > 0 && (
            <span className="rounded-lg bg-red-500 px-2 py-1 text-[10px] font-black text-white shadow-md">
              {faNum(pct)}٪ تخفیف
            </span>
          )}
          {p.isFeatured && (
            <span className="rounded-lg bg-black/80 px-2 py-1 text-[10px] font-black text-white shadow-md backdrop-blur">
              ویژه
            </span>
          )}
          {p.instantBooking && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2 py-1 text-[10px] font-black text-white shadow-md">
              <Zap className="h-3 w-3" /> رزرو فوری
            </span>
          )}
        </div>

        {/* شمارنده تصاویر واقعی */}
        {p.imageCount > 1 && (
          <span className="absolute bottom-2 right-2 z-[2] rounded-full bg-black/60 backdrop-blur text-white text-[10px] font-bold px-2 py-0.5 pointer-events-none">
            {faNum(p.imageCount)} تصویر
          </span>
        )}
      </div>

      {/* بدنه */}
      <div className="flex-1 min-w-0 p-3 flex flex-col gap-1.5">
        <h3 className="font-black text-[13px] leading-6 line-clamp-1 group-hover:text-primary transition-colors">{p.title}</h3>

        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">مکان: {p.locationLabel}{p.city && p.city !== p.locationLabel ? `، ${p.city}` : ""}</span>
          </span>
          {p.ratingAvg > 0 && (
            <span className="shrink-0 flex items-center gap-1 rounded-lg bg-muted px-1.5 py-0.5 text-[11px] font-black">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              {faNum(Math.round(p.ratingAvg * 10) / 10)}
              {p.reviewCount > 0 && <span className="text-muted-foreground font-bold">({faNum(p.reviewCount)} نظر)</span>}
            </span>
          )}
        </div>

        <p className="text-[11px] text-muted-foreground truncate">{stayCapacityLine(p)}</p>

        <div className="mt-auto pt-1">
          {pct > 0 && p.basePrice > 0 && (
            <s className="block text-[10px] text-muted-foreground tabular-nums">{money(p.basePrice)}</s>
          )}
          <div className="leading-5">
            <span className="text-[10px] text-muted-foreground">هر شب از </span>
            <span className="font-black text-primary text-sm">{nightly > 0 ? money(nightly) : "استعلام"}</span>
            {nightly > 0 && <span className="text-[10px] text-muted-foreground"> تومان</span>}
          </div>
        </div>
      </div>
    </article>
  );
}

/** اسکلتون کارت شبکه‌ای (سبک ججیگا) */
export function StayCardGridSkeleton() {
  return (
    <article className="rounded-2xl border bg-card overflow-hidden flex flex-col animate-pulse" aria-hidden="true">
      <div className="aspect-[4/3] bg-muted" />
      <div className="p-3 space-y-2.5">
        <div className="h-4 w-3/4 rounded bg-muted" />
        <div className="h-3 w-1/2 rounded bg-muted" />
        <div className="h-3 w-2/3 rounded bg-muted" />
        <div className="h-5 w-1/3 rounded bg-muted" />
      </div>
    </article>
  );
}
