"use client";

/**
 * صفحه اقامتگاه — سبک جاباما (/stay/complex-457831) با هویت ویلاسنتو:
 * گالری حرفه‌ای + کارت رزرو چسبان با تقویم شمسی قیمت‌دار + انتخاب نفرات +
 * امکانات/قوانین/نظرات/نقشه نشان/میزبان/اقامتگاه‌های مشابه.
 * تاریخ/نفرات انتخابی از نتایج جستجو به URL منتقل و در رزرو استفاده می‌شوند.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { setSupportContext, clearSupportContext } from "@/lib/support-context";
import { api, type StayDetailT, type StayAvailabilityT } from "@/lib/api";
import { JalaliRangeCalendar, type CalNightData } from "@/components/site/JalaliRangeCalendar";
import { GuestsSelector, type Guests } from "@/components/site/GuestsSelector";
import { stayUrlDatesToISO } from "@/lib/stayUrl";
import { StayLocationMap } from "@/components/site/StayMap";
import { StayCard } from "@/components/site/StayCard";
import { SmartImage } from "@/components/site/SmartImage";
import { EmptyState } from "@/components/site/misc";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { useAuth } from "@/lib/store";
import { faNum, faDateTime, money, nightsBetween, addDaysStr, compactFaPrice, isoToJalaliStr } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Star, MapPin, Share2, Heart, Zap, Users, BedDouble, Bath, Ruler, ShieldCheck, Video,
  CalendarDays, Clock, BadgeCheck, ChevronDown, ChevronUp, Images, CheckCircle2,
  XCircle, Loader2, PartyPopper, ArrowLeft, ChevronLeft, ChevronRight,
} from "lucide-react";
import {
  Waves, Droplets, CarFront, TreePine, Flame, Warehouse, ArrowUpDown, Baby,
  AirVent, Droplet, Fence, PanelTop, Dumbbell, Check, Armchair,
} from "lucide-react";

/** آیکون امکانات بر اساس key واقعی دیتابیس */
const AMENITY_ICON_MAP: Record<string, typeof Check> = {
  pool: Waves, jacuzzi: Droplets, parking: CarFront, garden: TreePine,
  bbq: Flame, security: ShieldCheck, furnished: Armchair, elevator: ArrowUpDown,
  warehouse: Warehouse, balcony: PanelTop, sport: Dumbbell, kids: Baby,
  central_ac: AirVent, heating: Flame, well: Droplet, wall: Fence,
};

function AmenityIcon({ aKey, icon, name }: { aKey: string; icon: string; name: string }) {
  const Comp = AMENITY_ICON_MAP[aKey] ?? (icon in AMENITY_ICON_MAP ? AMENITY_ICON_MAP[icon] : Check);
  return <Comp className="h-4 w-4 text-primary shrink-0" aria-label={name} />;
}

export function StayDetailView({ initialData }: { initialData: StayDetailT }) {
  const { me, openAuth } = useAuth();
  const qc = useQueryClient();
  const [d, setD] = useState<StayDetailT>(initialData);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [mapOpen, setMapOpen] = useState(false);
  const galleryTouchStartX = useRef<number | null>(null);
  const [allRules, setAllRules] = useState(false);
  const [mobileBookingOpen, setMobileBookingOpen] = useState(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingDone, setBookingDone] = useState<{ code: string; total: number; nights: number; expiresAt: string | null } | null>(null);
  const [favBusy, setFavBusy] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");

  const openGallery = (index = 0) => {
    setGalleryIndex(Math.max(0, Math.min(d.images.length - 1, index)));
    setGalleryOpen(true);
  };

  useEffect(() => {
    if (!galleryOpen || d.images.length < 2) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setGalleryIndex((current) => (current + 1) % d.images.length);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setGalleryIndex((current) => (current - 1 + d.images.length) % d.images.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [galleryOpen, d.images.length]);

  // Attach the real accommodation context to support conversations.
  useEffect(() => {
    if (d?.id && d.title) {
      setSupportContext({ type: "STAY", id: d.id, title: d.title, url: `/stay/${d.slug ?? d.id}`, image: d.images?.[0] });
    }
    return () => clearSupportContext();
  }, [d?.id, d?.title, d?.slug, d?.images?.[0]]);

  useEffect(() => {
    if (!me) return;
    setGuestName((current) => current || me.fullName || "");
    setGuestPhone((current) => current || me.phone || "");
  }, [me?.id, me?.fullName, me?.phone]);

  // ── URL: ورود از نتایج — پارامترهای شمسی جاباما به ISO تبدیل می‌شوند ──
  const [dates, setDates] = useState<{ checkIn: string; checkOut: string }>(() => {
    if (typeof window === "undefined") return { checkIn: "", checkOut: "" };
    return stayUrlDatesToISO(new URLSearchParams(window.location.search));
  });
  const [guests, setGuests] = useState<Guests>(() => {
    if (typeof window === "undefined") return { adults: 2, children: 0 };
    const sp = new URLSearchParams(window.location.search);
    return {
      adults: Math.max(1, Number(sp.get("adults")) || 2),
      children: Math.max(0, Number(sp.get("children")) || 0),
    };
  });

  useEffect(() => {
    const sp = new URLSearchParams();
    if (dates.checkIn && dates.checkOut) {
      // فرمت جاباما در URL (قرارداد سراسری بخش اقامتگاه‌ها)
      const jIn = isoToJalaliStr(dates.checkIn);
      const jOut = isoToJalaliStr(dates.checkOut);
      if (jIn && jOut) { sp.set("checkIn", jIn); sp.set("checkOut", jOut); }
    }
    if (guests.adults !== 2) sp.set("adults", String(guests.adults));
    if (guests.children !== 0) sp.set("children", String(guests.children));
    const q = sp.toString();
    window.history.replaceState(null, "", window.location.pathname + (q ? `?${q}` : ""));
  }, [dates, guests]);

  // ── داده واقعی تقویم (قیمت/مسدود/رزروشده) ──
  const {
    data: availability,
    isLoading: availabilityLoading,
    error: availabilityError,
    refetch: refetchAvailability,
  } = useQuery({
    queryKey: ["stay-availability", d.id],
    queryFn: () => api.get<StayAvailabilityT>(`/api/stays/${d.id}/availability?months=12`),
    staleTime: 60 * 1000,
    retry: 1,
  });

  const nightsMap = useMemo(() => {
    const m = new Map<string, CalNightData>();
    if (availability?.nights) {
      for (const n of availability.nights) {
        m.set(n.date, { price: n.price, disabled: n.isBlocked || n.isBooked });
      }
    }
    return m;
  }, [availability]);

  const minNights = availability?.minNights ?? d.minNights;

  // ── محاسبه قیمت بازه انتخابی (همان قاعده موتور رزرو) ──
  const quote = useMemo(() => {
    if (!availability || !dates.checkIn || !dates.checkOut) return null;
    if (dates.checkIn < availability.from || dates.checkOut > availability.to) return null;
    const nights = nightsBetween(dates.checkIn, dates.checkOut);
    if (nights <= 0) return null;

    let base = 0;
    for (let cur = dates.checkIn; cur < dates.checkOut; cur = addDaysStr(cur, 1)) {
      const info = nightsMap.get(cur);
      // Never show a guessed total. Every selected night must have fresh
      // availability and price data from the server.
      if (!info || info.disabled || info.price == null) return null;
      base += info.price;
    }
    const total = base + d.cleaningFee;
    return { nights, base, total };
  }, [availability, dates, nightsMap, d.cleaningFee]);

  const invalidRange = quote != null && quote.nights < minNights;

  // ── رزرو واقعی (POST /api/bookings — گارد سمت سرور assertAvailable) ──
  const book = async () => {
    if (!me) { openAuth("برای رزرو اقامتگاه وارد حساب شوید"); return; }
    if (availabilityLoading) {
      toast.info("تقویم اقامتگاه هنوز در حال دریافت است");
      return;
    }
    if (availabilityError || !availability) {
      toast.error("اطلاعات ظرفیت و تقویم دریافت نشده است؛ ابتدا دوباره تلاش کنید");
      return;
    }
    if (!dates.checkIn || !dates.checkOut || !quote || invalidRange) {
      toast.error(`لطفاً تاریخ معتبر با حداقل ${faNum(minNights)} شب انتخاب کنید`);
      return;
    }
    const normalizedPhone = guestPhone
      .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
      .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
      .replace(/[^+0-9]/g, "");
    if (guestName.trim().length < 2) {
      toast.error("نام و نام خانوادگی مهمان را وارد کنید");
      return;
    }
    if (normalizedPhone.replace(/\D/g, "").length < 10 || normalizedPhone.replace(/\D/g, "").length > 15) {
      toast.error("شماره تماس مهمان معتبر نیست");
      return;
    }
    setBookingBusy(true);
    try {
      const res = await api.post<{ code: string; totalAmount: number; status: string; nights: number; expiresAt: string | null }>("/api/bookings", {
        propertyId: d.id,
        checkIn: dates.checkIn,
        checkOut: dates.checkOut,
        adults: guests.adults,
        children: guests.children,
        guestName: guestName.trim(),
        guestPhone: normalizedPhone,
      });
      setBookingDone({ code: res.code, total: res.totalAmount, nights: res.nights, expiresAt: res.expiresAt });
      setMobileBookingOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBookingBusy(false);
    }
  };

  const toggleFav = async () => {
    if (!me) { openAuth("برای افزودن به علاقه‌مندی‌ها وارد حساب شوید"); return; }
    if (favBusy) return;
    setFavBusy(true);
    const was = d.favorited;
    setD((prev) => ({ ...prev, favorited: !was }));
    try {
      const res = await api.post<{ favorited: boolean }>("/api/favorites", { propertyId: d.id });
      setD((prev) => ({ ...prev, favorited: res.favorited }));
      void qc.invalidateQueries({ queryKey: ["favorites"] });
    } catch (err) {
      setD((prev) => ({ ...prev, favorited: was }));
      toast.error((err as Error).message);
    } finally {
      setFavBusy(false);
    }
  };

  const share = async () => {
    const url = `${window.location.origin}/stay/${encodeURIComponent(d.slug || d.id)}`;
    try {
      if (navigator.share) await navigator.share({ title: d.title, url });
      else { await navigator.clipboard.writeText(url); toast.success("لینک اقامتگاه کپی شد", { duration: 1500 }); }
    } catch { /* cancelled */ }
  };

  const capacityWarning = guests.adults + guests.children > d.capacity;
  const bookingCardProps = {
    d,
    dates,
    setDates,
    guests,
    setGuests,
    nightsMap,
    minNights,
    quote,
    invalidRange,
    capacityWarning,
    book,
    bookingBusy,
    availabilityLoading,
    availabilityReady: !!availability,
    availabilityError: !!availabilityError,
    retryAvailability: () => void refetchAvailability(),
    guestProfile: me ? { name: guestName, phone: guestPhone } : null,
    onGuestNameChange: setGuestName,
    onGuestPhoneChange: setGuestPhone,
  };
  const bookingCard = <BookingCard {...bookingCardProps} compact={false} />;
  // The mobile sheet uses a single calendar month so the rest of the booking
  // controls remain reachable in a bounded, independently scrollable panel.
  const mobileBookingCard = <BookingCard {...bookingCardProps} compact />;

  return (
    <div className="vs-stay-detail-page min-h-screen flex flex-col">
      <Header static />
      <div className="mx-auto max-w-7xl w-full px-3 md:px-6 pb-28 lg:pb-12 flex-1">
      {/* ── سربرگ ── */}
      <div className="pt-4 flex items-center justify-between gap-3 flex-wrap">
        <nav className="text-[11px] text-muted-foreground flex items-center gap-1" aria-label="مسیر">
          <a href="/" className="hover:text-primary">خانه</a>
          <span>/</span>
          <a href="/stay" className="hover:text-primary">اقامتگاه‌ها</a>
          {d.region?.nameEn && (
            <>
              <span>/</span>
              <Link href={`/stay/${d.region.nameEn}`} className="hover:text-primary">{d.locationLabel}</Link>
            </>
          )}
        </nav>
        <div className="flex items-center gap-1.5">
          <button onClick={toggleFav} disabled={favBusy} aria-label={d.favorited ? "حذف از علاقه‌مندی‌ها" : "افزودن به علاقه‌مندی‌ها"}
            className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold hover:border-primary/40 transition-colors",
              d.favorited && "bg-red-50 text-red-600 border-red-200")}>
            <Heart className={cn("h-3.5 w-3.5", d.favorited && "fill-current")} />
            {d.favorited ? "علاقه‌مندی" : "ذخیره"}
          </button>
          <button onClick={share} aria-label="اشتراک‌گذاری" className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold hover:border-primary/40 transition-colors">
            <Share2 className="h-3.5 w-3.5" /> اشتراک‌گذاری
          </button>
        </div>
      </div>

      <div className="mt-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="rounded-full bg-primary/10 text-primary text-[11px] font-black px-2.5 py-1">{d.typeLabel}</span>
          {d.instantBooking && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-black px-2.5 py-1">
              <Zap className="h-3 w-3" /> رزرو فوری
            </span>
          )}
          {d.isFeatured && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-black px-2.5 py-1">
              <Star className="h-3 w-3 fill-current" /> اقامتگاه ویژه
            </span>
          )}
        </div>
        <h1 className="text-xl md:text-2xl font-black leading-relaxed mt-2">{d.title}</h1>
        <div className="flex items-center gap-3 flex-wrap mt-1.5 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {d.locationLabel}{d.city && d.city !== d.locationLabel ? `، ${d.city}` : ""}</span>
          {d.ratingAvg > 0 && (
            <span className="flex items-center gap-1 font-black text-foreground">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /> {faNum(Math.round(d.ratingAvg * 10) / 10)}
              {d.reviewCount > 0 && <span className="font-bold text-muted-foreground">({faNum(d.reviewCount)} نظر)</span>}
            </span>
          )}
          <span>کد اقامتگاه: <b dir="ltr">{d.code}</b></span>
        </div>
      </div>

      {/* ── گالری ── */}
      <StayGallery images={d.images} title={d.title} onOpenAll={openGallery} />
      {d.videos && d.videos.length > 0 && (
        <section className="mt-6 rounded-2xl border bg-card p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-black"><Video className="h-4 w-4 text-primary" /> ویدیوهای معرفی اقامتگاه</h2>
            <span className="text-[10px] text-muted-foreground">{faNum(d.videos.length)} ویدیو</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {d.videos.map((video, index) => (
              <div key={video.url} className="overflow-hidden rounded-xl border bg-muted/20">
                <video src={video.url} poster={video.posterUrl ?? undefined} controls preload="metadata" playsInline className="aspect-video w-full bg-black" aria-label={"ویدیوی معرفی شماره " + (index + 1)} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── بدنه دو ستونه ── */}
      <div className="mt-6 grid lg:grid-cols-[1fr_380px] gap-6 items-start">
        {/* ستون اصلی */}
        <div className="min-w-0 flex flex-col gap-6">
          {/* مشخصات سریع */}
          <section className="rounded-2xl border bg-card p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { icon: Users, label: "ظرفیت", value: `${faNum(d.capacity)} نفر` },
              { icon: BedDouble, label: "اتاق خواب", value: `${faNum(d.bedrooms)}` },
              { icon: Bath, label: "سرویس بهداشتی", value: `${faNum(d.bathrooms)}` },
              { icon: Ruler, label: "متراژ", value: d.buildArea ? `${faNum(d.buildArea)} متر` : "—" },
            ].map((it) => (
              <div key={it.label} className="flex items-center gap-2.5 rounded-xl bg-muted/50 px-3 py-2.5">
                <it.icon className="h-4 w-4 text-primary shrink-0" />
                <div>
                  <div className="text-[10px] text-muted-foreground">{it.label}</div>
                  <div className="text-xs font-black">{it.value}</div>
                </div>
              </div>
            ))}
          </section>

          {/* معرفی */}
          {d.description && (
            <section>
              <h2 className="font-black text-sm mb-2">درباره اقامتگاه</h2>
              <p className="text-sm leading-8 text-muted-foreground whitespace-pre-line">{d.description}</p>
            </section>
          )}

          {/* امکانات */}
          {d.amenities.length > 0 && (
            <section>
              <h2 className="font-black text-sm mb-3">امکانات اقامتگاه</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {d.amenities.map((a) => (
                  <div key={a.key} className="flex items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-xs font-bold">
                    <AmenityIcon aKey={a.key} icon={a.icon} name={a.name} />
                    {a.name}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* قوانین */}
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-black text-sm mb-3">قوانین و شرایط اقامت</h2>
            <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
              <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5">
                <Clock className="h-4 w-4 text-primary" /> ورود: از ساعت <b>{faNum(d.checkInTime)}</b>
              </div>
              <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5">
                <Clock className="h-4 w-4 text-primary" /> خروج: تا ساعت <b>{faNum(d.checkOutTime)}</b>
              </div>
              <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5 sm:col-span-2">
                <ShieldCheck className="h-4 w-4 text-primary" /> سیاست لغو: <b>{d.cancelPolicyLabel}</b>
              </div>
              {d.minNights > 1 && (
                <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5 sm:col-span-2">
                  <CalendarDays className="h-4 w-4 text-primary" /> حداقل مدت اقامت: <b>{faNum(d.minNights)} شب</b>
                </div>
              )}
            </div>
            {d.rulesList.length > 0 && (
              <div className="mt-3">
                <ul className={cn("space-y-1.5 text-xs text-muted-foreground leading-6", !allRules && "line-clamp-3")}>
                  {d.rulesList.map((r, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-primary mt-1 shrink-0" /> {r}
                    </li>
                  ))}
                </ul>
                {d.rulesList.length > 3 && (
                  <button type="button" onClick={() => setAllRules(!allRules)} className="mt-1.5 text-xs font-bold text-primary flex items-center gap-1">
                    {allRules ? "نمایش کمتر" : "نمایش همه قوانین"} {allRules ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                )}
              </div>
            )}
          </section>

          {/* نظرات */}
          {d.reviews.length > 0 && (
            <section>
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <h2 className="font-black text-sm">نظرات مهمانان ({faNum(d.reviewCount)})</h2>
                <div className="flex items-center gap-1.5 rounded-xl bg-amber-50 border border-amber-200 px-3 py-1.5">
                  <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                  <span className="text-sm font-black">{faNum(Math.round(d.ratingAvg * 10) / 10)}</span>
                  <span className="text-[11px] text-muted-foreground">از ۵</span>
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-2.5 mb-4">
                {[
                  { key: "cleanliness", label: "پاکیزگی" },
                  { key: "accuracy", label: "مطابقت با آگهی" },
                  { key: "location", label: "موقعیت" },
                ].map((row) => {
                  const v = d.ratingBreakdown[row.key as keyof typeof d.ratingBreakdown] ?? 0;
                  return (
                    <div key={row.key} className="rounded-xl border bg-card px-3 py-2">
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span>{row.label}</span><span>{faNum(v)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted mt-1.5 overflow-hidden">
                        <div className="h-full rounded-full bg-amber-400" style={{ width: `${(v / 5) * 100}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="grid gap-3">
                {d.reviews.slice(0, 6).map((rev) => (
                  <article key={rev.id} className="rounded-2xl border bg-card p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="h-8 w-8 rounded-full bg-primary/10 text-primary grid place-items-center text-xs font-black">
                          {rev.userName.slice(0, 1)}
                        </span>
                        <div>
                          <div className="text-xs font-black">{rev.userName}</div>
                          <div className="text-[10px] text-muted-foreground">{faDateTime(rev.createdAt)}</div>
                        </div>
                      </div>
                      <span className="flex items-center gap-0.5 rounded-lg bg-muted px-2 py-1 text-[11px] font-black">
                        <Star className="h-3 w-3 fill-amber-400 text-amber-400" /> {faNum(rev.rating)}
                      </span>
                    </div>
                    <p className="text-xs leading-6 text-muted-foreground mt-2.5">{rev.comment}</p>
                    {rev.hostReply && (
                      <div className="mt-2 rounded-xl bg-muted/60 px-3 py-2 text-[11px] leading-6">
                        <b className="text-foreground">پاسخ میزبان:</b> {rev.hostReply}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* موقعیت + نقشه نشان */}
          <section>
            <h2 className="font-black text-sm mb-3">موقعیت اقامتگاه</h2>
            {d.lat != null && d.lng != null ? (
              <>
                {!mapOpen && <StayLocationMap lat={d.lat} lng={d.lng} price={d.basePrice} height={280} className="sm:h-[320px]" />}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                    موقعیت ثبت‌شده اقامتگاه روی نقشه نشان
                    {d.region?.geoStatus === "VERIFIED" && <BadgeCheck className="h-3.5 w-3.5 text-teal-600" />}
                  </p>
                  <button type="button" onClick={() => setMapOpen(true)} className="rounded-lg border px-3 py-2 text-xs font-bold hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    مشاهده نقشه بزرگ‌تر
                  </button>
                </div>
              </>
            ) : (
              <div className="rounded-2xl border border-dashed p-6 text-center text-xs text-muted-foreground">
                مختصات دقیق این اقامتگاه پس از تأیید میزبان روی نقشه نمایش داده می‌شود.
              </div>
            )}
          </section>

          {/* میزبان */}
          {d.host && (
            <section className="rounded-2xl border bg-card p-4 flex items-center gap-4">
              <span className="h-14 w-14 rounded-full bg-primary/10 text-primary grid place-items-center text-lg font-black overflow-hidden">
                {d.host.photo ? (
                  <SmartImage src={d.host.photo} alt={d.host.name} className="h-14 w-14 object-cover rounded-full" eager={false} />
                ) : d.host.name.slice(0, 1)}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-black">
                  میزبان: {d.host.name}
                  {d.host.verified && <BadgeCheck className="h-4 w-4 text-teal-600" />}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">عضو ویلاسنتو از {faDateTime(d.host.since)}</div>
              </div>
            </section>
          )}

          {/* مشابه‌ها */}
          {d.similar.length > 0 && (
            <section>
              <h2 className="font-black text-sm mb-3">اقامتگاه‌های مشابه در {d.locationLabel || d.city}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {d.similar.slice(0, 4).map((s) => (
                  <StayCard
                    key={s.id}
                    compact
                    p={{
                      id: s.id, code: "", slug: s.slug, title: s.title, type: "", typeLabel: s.typeLabel,
                      city: d.city, province: d.province, area: null, region: null,
                      locationLabel: s.locationLabel, address: "", lat: null, lng: null,
                      basePrice: s.basePrice, weekendPrice: 0, cleaningFee: 0, deposit: 0,
                      bedrooms: 0, bathrooms: 0, capacity: 0, beds: 0, minNights: 1,
                      instantBooking: s.instantBooking, ratingAvg: s.ratingAvg, reviewCount: s.reviewCount,
                      viewCount: 0, isFeatured: false, image: s.image, imageCount: 0, amenities: [],
                    }}
                  />
                ))}
              </div>
            </section>
          )}
        </div>

        {/* کارت رزرو (دسکتاپ چسبان) */}
        <aside className="hidden lg:block sticky top-4">
          {bookingCard}
        </aside>
      </div>

      {/* نوار رزرو موبایل */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-background/95 backdrop-blur border-t p-3">
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-[10px] text-muted-foreground">
              {quote ? `${faNum(quote.nights)} شب · مجموع` : "شبی از"}
            </div>
            <div className="text-sm font-black text-primary truncate">
              {money(quote ? quote.total : d.basePrice)} تومان
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileBookingOpen(true)}
            className="rounded-xl bg-primary text-primary-foreground text-sm font-black px-5 py-2.5 shrink-0"
          >
            رزرو اقامتگاه
          </button>
        </div>
      </div>

      {/* شیت رزرو موبایل: هدر ثابت + ناحیه اسکرول مستقل برای کل فرم */}
      <Sheet open={mobileBookingOpen} onOpenChange={setMobileBookingOpen}>
        <SheetContent
          side="bottom"
          className="h-[90vh] max-h-[90vh] min-h-0 gap-0 overflow-hidden overscroll-contain p-0 supports-[height:100dvh]:h-[90dvh] supports-[height:100dvh]:max-h-[90dvh]"
          dir="rtl"
        >
          <SheetHeader className="z-10 shrink-0 border-b bg-background/95 px-4 py-3 pr-12 backdrop-blur">
            <SheetTitle className="line-clamp-1 text-sm">رزرو {d.title}</SheetTitle>
          </SheetHeader>
          <div
            role="region"
            aria-label="اطلاعات و مراحل رزرو اقامتگاه"
            tabIndex={0}
            className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain touch-pan-y px-3 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            {mobileBookingCard}
          </div>
        </SheetContent>
      </Sheet>

      {/* گالری تمام‌صفحه با پشتیبانی صفحه‌کلید و Swipe موبایل */}
      <Dialog open={galleryOpen} onOpenChange={setGalleryOpen}>
        <DialogContent className="w-[min(96vw,1100px)] max-w-none border-0 bg-background p-2 sm:p-4" dir="rtl">
          <DialogHeader className="sr-only">
            <DialogTitle>گالری تصاویر {d.title}</DialogTitle>
            <DialogDescription>تصویر {faNum(galleryIndex + 1)} از {faNum(d.images.length)}؛ برای جابه‌جایی از کلیدهای جهت یا لمس استفاده کنید.</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-2 px-2 py-1">
            <span className="text-xs font-bold">{d.title}</span>
            <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] tabular-nums">{faNum(galleryIndex + 1)} / {faNum(d.images.length)}</span>
          </div>
          <div
            className="relative grid min-h-[45vh] place-items-center overflow-hidden rounded-xl bg-black"
            onTouchStart={(event) => { galleryTouchStartX.current = event.touches[0]?.clientX ?? null; }}
            onTouchEnd={(event) => {
              const startX = galleryTouchStartX.current;
              galleryTouchStartX.current = null;
              const endX = event.changedTouches[0]?.clientX;
              if (startX == null || endX == null || Math.abs(endX - startX) < 45 || d.images.length < 2) return;
              setGalleryIndex((current) => endX < startX
                ? (current + 1) % d.images.length
                : (current - 1 + d.images.length) % d.images.length);
            }}
          >
            {d.images[galleryIndex] && (
              <SmartImage
                src={d.images[galleryIndex]}
                alt={d.title + " — تصویر " + faNum(galleryIndex + 1)}
                className="max-h-[72vh] w-full object-contain"
                eager
              />
            )}
            {d.images.length > 1 && (
              <>
                <button type="button" onClick={() => setGalleryIndex((current) => (current - 1 + d.images.length) % d.images.length)} aria-label="تصویر قبلی"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-3 text-white hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                  <ChevronRight className="h-5 w-5" />
                </button>
                <button type="button" onClick={() => setGalleryIndex((current) => (current + 1) % d.images.length)} aria-label="تصویر بعدی"
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-3 text-white hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                  <ChevronLeft className="h-5 w-5" />
                </button>
              </>
            )}
          </div>
          {d.images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto py-1" aria-label="انتخاب تصویر">
              {d.images.map((image, index) => (
                <button key={image + index} type="button" onClick={() => setGalleryIndex(index)} aria-label={"نمایش تصویر " + faNum(index + 1)} aria-pressed={galleryIndex === index}
                  className={cn("h-16 w-20 shrink-0 overflow-hidden rounded-lg border-2", galleryIndex === index ? "border-primary" : "border-transparent opacity-70 hover:opacity-100")}>
                  <SmartImage src={image} alt="" className="h-full w-full object-cover" eager={false} />
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* نقشه بزرگ‌تر؛ نقشه کوچک در زمان بازشدن این پنجره از DOM خارج است تا دو نقشه همزمان فعال نمانند. */}
      <Dialog open={mapOpen} onOpenChange={setMapOpen}>
        <DialogContent className="w-[min(96vw,1100px)] max-w-none p-3 sm:p-5" dir="rtl">
          <DialogHeader>
            <DialogTitle>موقعیت اقامتگاه روی نقشه</DialogTitle>
            <DialogDescription>{d.locationLabel}{d.city && d.city !== d.locationLabel ? "، " + d.city : ""}</DialogDescription>
          </DialogHeader>
          {mapOpen && d.lat != null && d.lng != null && (
            <StayLocationMap lat={d.lat} lng={d.lng} price={d.basePrice} height="min(72vh,720px)" />
          )}
        </DialogContent>
      </Dialog>

      {/* موفقیت رزرو */}
      <Dialog open={!!bookingDone} onOpenChange={(v) => !v && setBookingDone(null)}>
        <DialogContent className="max-w-sm text-center" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-center gap-2 text-base">
              <PartyPopper className="h-5 w-5 text-primary" /> درخواست رزرو ثبت شد
            </DialogTitle>
            <DialogDescription className="text-xs leading-6">
              کد رزرو شما <b dir="ltr">{bookingDone?.code}</b> است و مبلغ {bookingDone && money(bookingDone.total)} تومان برای <b>{faNum(bookingDone?.nights ?? 0)} شب</b> ثبت شد.
              وضعیت: در انتظار پرداخت؛ رزرو تا تکمیل پرداخت قطعی نیست. {bookingDone?.expiresAt ? <>ظرفیت تا <b>{faDateTime(bookingDone.expiresAt)}</b> برای شما نگه داشته می‌شود و پس از پایان مهلت، درخواست منقضی خواهد شد.</> : "مهلت نگه‌داشت ظرفیت مشخص نشده است."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <a href="/#/account/bookings" className="flex-1 rounded-xl bg-primary text-primary-foreground text-xs font-black py-2.5">
              پیگیری رزروها
            </a>
            <button onClick={() => setBookingDone(null)} className="flex-1 rounded-xl border text-xs font-black py-2.5">
              بستن
            </button>
          </div>
        </DialogContent>
      </Dialog>
      </div>

      <Footer />
    </div>
  );
}

// ───────────────────────── کارت رزرو ─────────────────────────

function BookingCard({
  d, dates, setDates, guests, setGuests, nightsMap, minNights, quote, invalidRange, capacityWarning, book, bookingBusy,
  availabilityLoading, availabilityReady, availabilityError, retryAvailability, guestProfile, onGuestNameChange, onGuestPhoneChange, compact,
}: {
  d: StayDetailT;
  dates: { checkIn: string; checkOut: string };
  setDates: (v: { checkIn: string; checkOut: string }) => void;
  guests: Guests;
  setGuests: (g: Guests) => void;
  nightsMap: Map<string, CalNightData>;
  minNights: number;
  quote: { nights: number; base: number; total: number } | null;
  invalidRange: boolean;
  capacityWarning: boolean;
  book: () => void;
  bookingBusy: boolean;
  availabilityLoading: boolean;
  availabilityReady: boolean;
  availabilityError: boolean;
  retryAvailability: () => void;
  guestProfile: { name: string; phone: string } | null;
  onGuestNameChange: (value: string) => void;
  onGuestPhoneChange: (value: string) => void;
  compact?: boolean;
}) {
  return (
    <div className="rounded-2xl border bg-card shadow-sm overflow-hidden">
      <div className="p-4 border-b bg-gradient-to-l from-primary/5 to-transparent">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-[10px] text-muted-foreground">شبی از</span>
            <div className="text-lg font-black text-primary leading-6">
              {money(d.basePrice)} <span className="text-[10px] font-bold text-muted-foreground">تومان</span>
            </div>
            {d.weekendPrice > d.basePrice && (
              <div className="text-[10px] text-muted-foreground">پنجشنبه و جمعه: {compactFaPrice(d.weekendPrice)} تومان</div>
            )}
          </div>
          {d.ratingAvg > 0 && (
            <span className="flex items-center gap-1 rounded-xl bg-muted px-2.5 py-1.5 text-xs font-black">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /> {faNum(Math.round(d.ratingAvg * 10) / 10)}
            </span>
          )}
        </div>
      </div>

      <div className="p-4">
        {availabilityLoading ? (
          <div className="rounded-xl border bg-muted/30 p-6 text-center space-y-2" role="status" aria-live="polite">
            <Loader2 className="h-6 w-6 animate-spin mx-auto text-primary" />
            <p className="text-xs font-bold">در حال دریافت تقویم، قیمت‌ها و ظرفیت واقعی اقامتگاه…</p>
            <p className="text-[10px] text-muted-foreground">تا تکمیل دریافت اطلاعات، روزی به‌صورت آزاد فرض نمی‌شود.</p>
          </div>
        ) : availabilityError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center space-y-2" role="alert">
            <p className="text-xs font-bold text-red-700">دریافت تقویم اقامتگاه ناموفق بود.</p>
            <button type="button" onClick={retryAvailability} className="rounded-lg bg-red-700 text-white text-xs font-bold px-3 py-2">تلاش مجدد</button>
          </div>
        ) : (
          <JalaliRangeCalendar
            value={{ checkIn: dates.checkIn, checkOut: dates.checkOut }}
            onChange={(v) => setDates({ checkIn: v.checkIn, checkOut: v.checkOut })}
            nights={nightsMap}
            minNights={minNights}
            monthsShown={compact ? 1 : 2}
            maxMonthsAhead={12}
          />
        )}

        <div className="mt-4 rounded-xl border bg-muted/40 p-2.5">
          <GuestsSelector value={guests} onChange={setGuests} max={d.capacity} />
          {capacityWarning && (
            <p className="text-[11px] text-red-600 font-bold flex items-center gap-1 px-2 pb-1">
              <XCircle className="h-3.5 w-3.5" /> ظرفیت این اقامتگاه حداکثر {faNum(d.capacity)} نفر است
            </p>
          )}
        </div>

        {guestProfile ? (
          <div className="mt-3 rounded-xl border p-3 space-y-2.5">
            <div className="text-xs font-black flex items-center gap-1.5"><Users className="h-4 w-4 text-primary" /> اطلاعات مهمان و تماس</div>
            <label className="block space-y-1">
              <span className="text-[10px] text-muted-foreground">نام و نام خانوادگی</span>
              <input value={guestProfile.name} onChange={(e) => onGuestNameChange(e.target.value)} maxLength={100}
                className="w-full h-10 rounded-lg border bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-primary/30" placeholder="نام مهمان" />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] text-muted-foreground">شماره تماس</span>
              <input value={guestProfile.phone} onChange={(e) => onGuestPhoneChange(e.target.value)} inputMode="tel" dir="ltr"
                className="w-full h-10 rounded-lg border bg-background px-3 text-xs text-left outline-none focus:ring-2 focus:ring-primary/30" placeholder="09xxxxxxxxx" />
            </label>
            <p className="text-[10px] text-muted-foreground">اطلاعات تماس در درخواست رزرو ثبت می‌شود و در اختیار میزبانِ همان اقامتگاه قرار می‌گیرد.</p>
          </div>
        ) : (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-800">
            برای ثبت رزرو، ابتدا از بخش ورود حساب کاربری وارد شوید.
          </div>
        )}

        {/* ریز قیمت */}
        {quote && (
          <div className="mt-4 rounded-xl border bg-background p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between text-muted-foreground">
              <span>{faNum(quote.nights)} شب × {money(Math.round(quote.base / quote.nights))}</span>
              <span className="font-bold text-foreground">{money(quote.base)}</span>
            </div>
            {d.cleaningFee > 0 && (
              <div className="flex items-center justify-between text-muted-foreground">
                <span>هزینه پاک‌سازی</span>
                <span className="font-bold text-foreground">{money(d.cleaningFee)}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-2 border-t text-sm font-black">
              <span>مبلغ قابل پرداخت</span>
              <span className="text-primary">{money(quote.total)} تومان</span>
            </div>
            {invalidRange && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-bold">
                حداقل مدت اقامت در این اقامتگاه {faNum(minNights)} شب است — بازه خودکار اصلاح می‌شود.
              </p>
            )}
            {d.deposit > 0 && (
              <p className="text-[10px] text-muted-foreground">ودیعه: {money(d.deposit)} تومان (طبق قوانین اقامتگاه)</p>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={book}
          disabled={bookingBusy || availabilityLoading || availabilityError || !availabilityReady || !dates.checkIn || !dates.checkOut || !quote || invalidRange || capacityWarning}
          className={cn(
            "mt-4 w-full rounded-xl bg-primary text-primary-foreground text-sm font-black py-3 flex items-center justify-center gap-2 transition-opacity",
            (bookingBusy || availabilityLoading || availabilityError || !availabilityReady || !dates.checkIn || !dates.checkOut || !quote || invalidRange || capacityWarning) && "opacity-50 cursor-not-allowed"
          )}
        >
          {bookingBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
          {availabilityLoading ? "در حال دریافت تقویم…" : availabilityError ? "تقویم در دسترس نیست" : !dates.checkIn || !dates.checkOut ? "ابتدا تاریخ ورود و خروج را انتخاب کنید" : d.instantBooking ? "رزرو فوری اقامتگاه" : "درخواست رزرو"}
        </button>
        {!dates.checkIn && (
          <p className="text-center text-[11px] text-muted-foreground mt-2">برای دیدن قیمت دقیق، تاریخ اقامت را انتخاب کنید</p>
        )}
        {dates.checkIn && !dates.checkOut && (
          <p className="text-center text-[11px] text-muted-foreground mt-2">حالا تاریخ خروج را انتخاب کنید</p>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── گالری ─────────────────────────

function StayGallery({ images, title, onOpenAll }: { images: string[]; title: string; onOpenAll: (index?: number) => void }) {
  if (!images.length) {
    return (
      <div className="mt-4 rounded-2xl border border-dashed bg-muted/40 p-10 text-center text-sm text-muted-foreground">
        تصویری برای این اقامتگاه ثبت نشده است.
      </div>
    );
  }
  const [main, ...rest] = images;
  return (
    <div className="mt-4 relative rounded-2xl overflow-hidden">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 h-[260px] sm:h-[340px] md:h-[420px]">
        <button type="button" onClick={() => onOpenAll(0)} aria-label="نمایش تصویر اصلی در گالری" className="relative overflow-hidden bg-muted text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
          <SmartImage src={main} alt={`${title} — تصویر اصلی`} className="h-full w-full object-cover hover:scale-105 transition-transform duration-500" eager />
        </button>
        <div className="hidden md:grid grid-cols-2 grid-rows-2 gap-1.5">
          {rest.slice(0, 4).map((img, i) => (
            <button key={img + i} type="button" onClick={() => onOpenAll(i + 1)} aria-label={"نمایش تصویر " + faNum(i + 2)} className="relative min-h-0 overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
              <SmartImage src={img} alt={`${title} — تصویر ${faNum(i + 2)}`} className="h-full w-full object-cover hover:scale-105 transition-transform duration-500" eager={false} />
            </button>
          ))}
        </div>
      </div>
      {images.length > 1 && (
        <button
          type="button"
          onClick={() => onOpenAll(0)}
          className="absolute bottom-4 left-4 z-10 flex items-center gap-1.5 rounded-xl bg-background/90 backdrop-blur border px-3.5 py-2 text-xs font-black hover:border-primary/40 transition-colors"
        >
          <Images className="h-4 w-4" /> مشاهده همه {faNum(images.length)} تصویر
        </button>
      )}
    </div>
  );
}

export function StayDetailViewFallback({ message }: { message: string }) {
  return <div className="mx-auto max-w-7xl px-4 py-16"><EmptyState icon={<ArrowLeft className="h-8 w-8" />} title="اقامتگاه یافت نشد" desc={message} /></div>;
}
