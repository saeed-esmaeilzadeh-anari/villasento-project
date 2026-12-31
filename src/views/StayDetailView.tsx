"use client";

/**
 * صفحه جزئیات اقامتگاه — بازسازی مو به مو از ججیگا (jajiga.com/room/3221275):
 * تب‌های چسبان تصاویر/مشخصات/نرخ/نقشه/نظرات/میزبان + گالری با اکشن شناور +
 * مشخصات کامل + فضای خواب + امکانات با «مشاهده همه» + ویژگی‌ها +
 * «تقویم / نرخ» با راهنمای تقویم و پاک‌کردن + مقررات لغو رزرو و اقامتگاه +
 * نقشه + امتیازات + نظرات با «مشاهده همه» + میزبان + سایر اقامتگاه‌های میزبان +
 * اقامتگاه‌های مشابه + کارت رزرو چسبان (نرخ هر شب / تاریخ سفر / نفرات /
 * ثبت درخواست رزرو / ضمانت تحویل / راهنمای رزرو).
 *
 * قاعده داده: هر ردیف فقط از فیلدهای واقعی API ساخته می‌شود؛ تعداد «رزرو موفق»
 * شمارش واقعی رزروهای تأییدشده است و بخشی که داده واقعی ندارد نمایش داده نمی‌شود.
 * منطق خالص در src/lib/stayDetailJajiga.ts است تا از اسکریپت تست اجرا شود.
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
import { SmartImage } from "@/components/site/SmartImage";
import { EmptyState } from "@/components/site/misc";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { useAuth } from "@/lib/store";
import { faNum, faDateTime, money, nightsBetween, addDaysStr, compactFaPrice, isoToJalaliStr, faDigitsToEn } from "@/lib/fa";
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
  Home, Layers, Hash, Trees, Copy, CircleHelp, MessageCircleQuestion, Info,
} from "lucide-react";
import {
  STAY_SECTION_TABS, staySpecRows, stayFeatureChips, stayTrustLine,
  cancelPolicyDetail, ratingCategoryRows, similarSpecLine, hostStaysHeading,
  bookingGuideFaqs, bookingGuaranteeFa,
  type StaySpecRow,
} from "@/lib/stayDetailJajiga";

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

/** آیکون ردیف‌های مشخصات (سبک ججیگا) */
const SPEC_ICON_MAP: Record<string, typeof Check> = {
  home: Home, "map-pin": MapPin, users: Users, bed: BedDouble,
  ruler: Ruler, trees: Trees, bath: Bath, layers: Layers, hash: Hash,
};

function SpecIcon({ icon }: { icon: string }) {
  const Comp = SPEC_ICON_MAP[icon] ?? Info;
  return <Comp className="h-4 w-4 text-primary shrink-0" />;
}

// ───────────── ابزار ناوبری بخش‌ها ─────────────

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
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
  const [descExpanded, setDescExpanded] = useState(false);
  const [allAmenities, setAllAmenities] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [guaranteeOpen, setGuaranteeOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string>("gallery");
  const [copied, setCopied] = useState(false);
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

  // Attach the real accommodation context to support conversations (گزارش خطا).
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

  // ── Scroll-spy تب‌های چسبان (سبک ججیگا) ──
  useEffect(() => {
    const ids = STAY_SECTION_TABS.map((t) => t.id as string);
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target?.id) setActiveSection(visible.target.id);
      },
      { rootMargin: "-30% 0px -55% 0px", threshold: [0, 0.15, 0.4] },
    );
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [d.images.length]);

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
    const normalizedPhone = faDigitsToEn(guestPhone).replace(/[^+0-9]/g, "");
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

  /** کپی کد اقامتگاه — بازخورد «کپی شد» (سبک ججیگا) */
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(d.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("کپی کد انجام نشد");
    }
  };

  /** «گزارش خطا» — باز کردن پشتیبانی آنلاین واقعی با کانتکست همین اقامتگاه */
  const reportError = () => {
    const badge = document.querySelector<HTMLElement>('[aria-label="باز کردن پشتیبانی آنلاین ویلاسنتو"]');
    if (badge) {
      badge.click();
      toast.info("گفتگوی پشتیبانی با اطلاعات همین اقامتگاه باز شد");
    } else {
      toast.error("پشتیبانی آنلاین هنوز بارگذاری نشده است؛ چند لحظه بعد دوباره تلاش کنید");
    }
  };

  const capacityWarning = guests.adults + guests.children > d.capacity;
  const trustLine = stayTrustLine(d.bookingsCount);
  const featureChips = useMemo(() => stayFeatureChips(d), [d.isFeatured, d.instantBooking, d.ratingAvg, d.reviewCount, d.host?.verified]);
  const specRows = useMemo(() => staySpecRows(d), [d.typeLabel, d.region?.type, d.capacity, d.bedrooms, d.beds, d.buildArea, d.landArea, d.bathrooms, d.floors, d.code]);
  const ratingRows = useMemo(() => ratingCategoryRows(d.ratingBreakdown), [d.ratingBreakdown]);
  const hostSectionTitle = hostStaysHeading(d.host?.name);
  const visibleAmenities = allAmenities ? d.amenities : d.amenities.slice(0, 8);
  const descriptionClamped = !descExpanded && (d.description?.length ?? 0) > 320;

  const bookingCardProps = {
    d,
    dates,
    setDates,
    guests,
    setGuests,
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
    onOpenGuarantee: () => setGuaranteeOpen(true),
    onOpenGuide: () => setGuideOpen(true),
  };
  const bookingCard = <BookingCard {...bookingCardProps} compact={false} />;
  const mobileBookingCard = <BookingCard {...bookingCardProps} compact />;

  return (
    <div className="vs-stay-detail-page min-h-screen flex flex-col">
      <Header static />
      <div id="vs-main" tabIndex={-1} className="mx-auto max-w-7xl w-full px-3 md:px-6 pb-28 lg:pb-12 flex-1 outline-none">

        {/* ── breadcrumb (سبک ججیگا: اجاره روزانه ویلا / استان / منطقه) ── */}
        <nav className="pt-4 text-[11px] text-muted-foreground flex items-center gap-1 flex-wrap" aria-label="مسیر">
          <Link href="/" className="hover:text-primary">منو اصلی</Link>
          <span>/</span>
          <Link href="/stay" className="hover:text-primary">اجاره روزانه ویلا</Link>
          {d.province && (
            <>
              <span>/</span>
              <span>{d.province}</span>
            </>
          )}
          {d.locationLabel && (
            <>
              <span>/</span>
              {d.region?.nameEn ? (
                <Link href={`/stay/${d.region.nameEn}`} className="hover:text-primary">{d.locationLabel}</Link>
              ) : (
                <span>{d.locationLabel}</span>
              )}
            </>
          )}
        </nav>

        {/* ── عنوان + امتیاز + رزرو موفق + کد قابل کپی ── */}
        <div className="mt-2" id="stay-title">
          {featureChips.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              {featureChips.map((chip) => (
                <span key={chip.key} className="rounded-full bg-primary/10 text-primary text-[11px] font-black px-2.5 py-1">
                  {chip.label}
                </span>
              ))}
            </div>
          )}
          <h1 className="text-xl md:text-2xl font-black leading-relaxed mt-2">{d.title}</h1>
          <div className="flex items-center gap-3 flex-wrap mt-1.5 text-xs text-muted-foreground">
            {d.ratingAvg > 0 && (
              <button
                type="button"
                onClick={() => scrollToSection("reviews")}
                className="flex items-center gap-1 font-black text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md px-1"
                aria-label="پرش به بخش نظرات"
              >
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /> {faNum(Math.round(d.ratingAvg * 10) / 10)}
                {d.reviewCount > 0 && <span className="font-bold text-muted-foreground">({faNum(d.reviewCount)} نظر)</span>}
              </button>
            )}
            {trustLine && (
              <span className="flex items-center gap-1 text-emerald-700 font-bold">
                <BadgeCheck className="h-3.5 w-3.5" /> {trustLine}
              </span>
            )}
            {/* کد اقامتگاه قابل کپی — بازخورد «کپی شد» (سبک ججیگا) */}
            <span className="flex items-center gap-1.5 rounded-lg border bg-card px-2 py-1">
              <span>کد:</span>
              <b dir="ltr">{d.code}</b>
              <button
                type="button"
                onClick={copyCode}
                aria-label="کپی کد اقامتگاه"
                className="grid place-items-center rounded-md p-1 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Copy className={cn("h-3.5 w-3.5", copied && "text-primary")} />
              </button>
              {copied && <span className="text-[10px] font-bold text-primary">کپی شد</span>}
            </span>
          </div>
        </div>

        {/* ── تب‌های چسبان ناوبری بخش‌ها (سبک ججیگا) ── */}
        <StaySectionTabs active={activeSection} onJump={scrollToSection} />

        {/* ── گالری با اکشن شناور اشتراک/علاقه‌مندی (سبک ججیگا) ── */}
        <div id="gallery" className="scroll-mt-28">
          <StayGallery
            images={d.images}
            title={d.title}
            favorited={d.favorited}
            favBusy={favBusy}
            onToggleFav={toggleFav}
            onShare={share}
            onOpenAll={openGallery}
          />
        </div>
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
        <div className="mt-8 grid lg:grid-cols-[1fr_380px] gap-8 items-start">
          {/* ستون اصلی — ترتیب بخش‌ها دقیقاً مثل ججیگا */}
          <div className="min-w-0 flex flex-col">

            {/* مشخصات */}
            <section id="specs" className="scroll-mt-28 py-5 border-b">
              <h3 className="font-black text-base mb-4">مشخصات</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
                {specRows.map((row) => (
                  <SpecRowLine key={row.label + row.value} row={row} />
                ))}
              </div>
            </section>

            {/* درباره اقامتگاه */}
            {d.description && (
              <section className="py-5 border-b">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h3 className="font-black text-base">درباره اقامتگاه</h3>
                  <button
                    type="button"
                    onClick={reportError}
                    className="text-[11px] font-bold text-muted-foreground hover:text-primary flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md px-1"
                  >
                    <CircleHelp className="h-3.5 w-3.5" /> گزارش خطا
                  </button>
                </div>
                <p className={cn("text-sm leading-8 text-muted-foreground whitespace-pre-line", descriptionClamped && "line-clamp-6")}>
                  {d.description}
                </p>
                {(d.description?.length ?? 0) > 320 && (
                  <button
                    type="button"
                    onClick={() => setDescExpanded(!descExpanded)}
                    className="mt-2 text-xs font-black text-primary flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md px-1"
                  >
                    {descExpanded ? "مشاهده کمتر" : "مشاهده بیشتر"}
                    {descExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                )}
              </section>
            )}

            {/* سایر اقامتگاه‌های میزبان */}
            {hostSectionTitle && (d.hostStays?.length ?? 0) > 0 && (
              <section className="py-5 border-b">
                <h3 className="font-black text-base mb-1">{hostSectionTitle}</h3>
                <p className="text-[11px] text-muted-foreground mb-3">{faNum(d.hostStays!.length)} اقامتگاه دیگر از همین میزبان</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {d.hostStays!.map((h) => (
                    <HostStayCard key={h.id} stay={h} />
                  ))}
                </div>
              </section>
            )}

            {/* فضای خواب */}
            {d.beds > 0 && (
              <section className="py-5 border-b">
                <h3 className="font-black text-base mb-4">
                  فضای خواب{d.bedrooms > 0 && <span className="text-muted-foreground font-bold text-sm"> — {faNum(d.bedrooms)} اتاق خواب</span>}
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
                    <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10">
                      <BedDouble className="h-5 w-5 text-primary" />
                    </span>
                    <div>
                      <div className="text-sm font-black">فضای خواب اقامتگاه</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{faNum(d.beds)} دست رختخواب</div>
                    </div>
                  </div>
                  {d.bedrooms > 0 && (
                    <div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
                      <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10">
                        <Home className="h-5 w-5 text-primary" />
                      </span>
                      <div>
                        <div className="text-sm font-black">{faNum(d.bedrooms)} اتاق خواب</div>
                        <div className="text-xs text-muted-foreground mt-0.5">{d.floors > 0 ? `${faNum(d.floors)} طبقه` : "در محدوده اقامتگاه"}</div>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* امکانات */}
            {d.amenities.length > 0 && (
              <section className="py-5 border-b">
                <h3 className="font-black text-base mb-4">امکانات</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {visibleAmenities.map((a) => (
                    <div key={a.key} className="flex items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-xs font-bold">
                      <AmenityIcon aKey={a.key} icon={a.icon} name={a.name} />
                      {a.name}
                    </div>
                  ))}
                </div>
                {d.amenities.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setAllAmenities(!allAmenities)}
                    className="mt-3 rounded-xl bg-foreground text-background text-xs font-black px-4 py-2 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {allAmenities ? "نمایش کمتر" : `مشاهده همه (${faNum(d.amenities.length)} گزینه)`}
                    {allAmenities ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                )}
              </section>
            )}

            {/* ویژگی‌ها */}
            {featureChips.length > 0 && (
              <section className="py-5 border-b">
                <h3 className="font-black text-base mb-4">ویژگی‌ها</h3>
                <div className="flex items-center gap-2 flex-wrap">
                  {featureChips.map((chip) => (
                    <span key={chip.key} className="inline-flex items-center gap-1.5 rounded-xl border bg-card px-3.5 py-2 text-xs font-black">
                      <Check className="h-3.5 w-3.5 text-primary" /> {chip.label}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* تقویم / نرخ */}
            <section id="calendar" className="scroll-mt-28 py-5 border-b">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-1">
                <h3 className="font-black text-base">تقویم / نرخ</h3>
                <button
                  type="button"
                  onClick={reportError}
                  className="text-[11px] font-bold text-muted-foreground hover:text-primary flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md px-1"
                >
                  <CircleHelp className="h-3.5 w-3.5" /> گزارش خطا
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground mb-3">ارقام روی تقویم به تومان می‌باشند</p>
              {availabilityLoading ? (
                <div className="rounded-xl border bg-muted/30 p-6 text-center space-y-2" role="status" aria-live="polite">
                  <Loader2 className="h-6 w-6 animate-spin mx-auto text-primary" />
                  <p className="text-xs font-bold">در حال دریافت تقویم، قیمت‌ها و ظرفیت واقعی اقامتگاه…</p>
                </div>
              ) : availabilityError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center space-y-2" role="alert">
                  <p className="text-xs font-bold text-red-700">دریافت تقویم اقامتگاه ناموفق بود.</p>
                  <button type="button" onClick={() => void refetchAvailability()} className="rounded-lg bg-red-700 text-white text-xs font-bold px-3 py-2">تلاش مجدد</button>
                </div>
              ) : (
                <>
                  <JalaliRangeCalendar
                    value={{ checkIn: dates.checkIn, checkOut: dates.checkOut }}
                    onChange={(v) => setDates({ checkIn: v.checkIn, checkOut: v.checkOut })}
                    nights={nightsMap}
                    minNights={minNights}
                    monthsShown={2}
                    maxMonthsAhead={12}
                  />
                  <div className="mt-3 flex items-center justify-between flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setLegendOpen(true)}
                      className="rounded-xl border px-3.5 py-2 text-xs font-black flex items-center gap-1.5 hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <MessageCircleQuestion className="h-3.5 w-3.5" /> راهنمای تقویم
                    </button>
                    {(dates.checkIn || dates.checkOut) && (
                      <button
                        type="button"
                        onClick={() => setDates({ checkIn: "", checkOut: "" })}
                        className="rounded-xl border px-3.5 py-2 text-xs font-black flex items-center gap-1.5 hover:border-red-300 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        پاک کردن
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>

            {/* مقررات لغو رزرو */}
            <section className="py-5 border-b">
              <h3 className="font-black text-base mb-3">مقررات لغو رزرو</h3>
              <div className="rounded-2xl border bg-card p-4 space-y-2">
                <p className="text-sm font-black text-foreground">{d.cancelPolicyLabel}</p>
                <p className={cn("text-xs leading-7 text-muted-foreground", !allRules && "line-clamp-3")}>
                  {cancelPolicyDetail(d.cancelPolicy)}
                </p>
                <button
                  type="button"
                  onClick={() => setAllRules(!allRules)}
                  className="text-xs font-black text-primary flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md px-1"
                >
                  {allRules ? "توضیحات کمتر" : "توضیحات بیشتر"}
                  {allRules ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
              </div>
            </section>

            {/* مقررات اقامتگاه */}
            <section className="py-5 border-b">
              <h3 className="font-black text-base mb-4">مقررات اقامتگاه</h3>
              <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5">
                  <Clock className="h-4 w-4 text-primary" /> ساعت ورود از <b>{faNum(d.checkInTime)}</b>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5">
                  <Clock className="h-4 w-4 text-primary" /> ساعت خروج تا <b>{faNum(d.checkOutTime)}</b>
                </div>
              </div>
              {d.rulesList.length > 0 && (
                <div className="mt-3">
                  <ul className={cn("space-y-1.5 text-xs text-muted-foreground leading-6", !allRules && "line-clamp-4")}>
                    {d.rulesList.map((r, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-primary mt-1 shrink-0" /> {r}
                      </li>
                    ))}
                  </ul>
                  {d.rulesList.length > 4 && (
                    <button type="button" onClick={() => setAllRules(!allRules)} className="mt-1.5 text-xs font-bold text-primary flex items-center gap-1">
                      {allRules ? "نمایش کمتر" : "نمایش همه مقررات"} {allRules ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
              )}
              {d.minNights > 1 && (
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5 text-xs">
                  <CalendarDays className="h-4 w-4 text-primary" /> حداقل مدت اقامت: <b>{faNum(d.minNights)} شب</b>
                </div>
              )}
            </section>

            {/* نقشه */}
            <section id="map" className="scroll-mt-28 py-5 border-b">
              <h3 className="font-black text-base mb-4">نقشه</h3>
              {d.lat != null && d.lng != null ? (
                <>
                  {!mapOpen && <StayLocationMap lat={d.lat} lng={d.lng} price={d.basePrice} card={{ title: d.title, href: `/stay/${encodeURIComponent(d.slug || d.id)}`, image: d.images?.[0], price: d.basePrice, bedrooms: d.bedrooms, area: d.buildArea, capacity: d.capacity, rating: d.ratingAvg, reviewCount: d.reviewCount }} height={440} className="sm:!h-[520px]" />}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                      موقعیت تقریبی اقامتگاه روی نقشه
                      {d.region?.geoStatus === "VERIFIED" && <BadgeCheck className="h-3.5 w-3.5 text-teal-600" />}
                    </p>
                    <button type="button" onClick={() => setMapOpen(true)} className="rounded-xl border px-3.5 py-2 text-xs font-black hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                      نمایش نقشه بزرگ‌تر
                    </button>
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-dashed p-6 text-center text-xs text-muted-foreground">
                  مختصات دقیق این اقامتگاه پس از تأیید میزبان روی نقشه نمایش داده می‌شود.
                </div>
              )}
            </section>

            {/* امتیازات */}
            {d.reviewCount > 0 && (
              <section className="py-5 border-b">
                <h3 className="font-black text-base mb-4">امتیازات ({faNum(d.reviewCount)} مهمان)</h3>
                <div className="rounded-2xl border bg-card p-4">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl font-black">{faNum(Math.round(d.ratingAvg * 10) / 10)}</span>
                      <span className="text-xs text-muted-foreground font-bold">از ۵</span>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star key={i} className={cn("h-4 w-4", i < Math.round(d.ratingAvg) ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")} />
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">بر اساس امتیازات واقعی مهمانان این اقامتگاه</p>
                  {ratingRows.length > 0 && (
                    <div className="mt-4 grid sm:grid-cols-3 gap-2.5">
                      {ratingRows.map((row) => (
                        <div key={row.key} className="rounded-xl border px-3 py-2">
                          <div className="flex items-center justify-between text-[11px] font-bold">
                            <span>{row.label}</span><span>{faNum(row.value)}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-muted mt-1.5 overflow-hidden">
                            <div className="h-full rounded-full bg-amber-400" style={{ width: `${(row.value / 5) * 100}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* نظرات */}
            {d.reviews.length > 0 && (
              <section id="reviews" className="scroll-mt-28 py-5 border-b">
                <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                  <h3 className="font-black text-base">نظرات</h3>
                  <div className="flex items-center gap-1.5 rounded-xl bg-amber-50 border border-amber-200 px-3 py-1.5">
                    <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                    <span className="text-sm font-black">{faNum(Math.round(d.ratingAvg * 10) / 10)}</span>
                    <span className="text-[11px] text-muted-foreground">از ۵</span>
                  </div>
                </div>
                <div className="grid gap-3">
                  {d.reviews.slice(0, 3).map((rev) => (
                    <ReviewCard key={rev.id} rev={rev} />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setReviewsOpen(true)}
                  className="mt-3 rounded-xl bg-foreground text-background text-xs font-black px-4 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  مشاهده همه ({faNum(d.reviewCount)} نظر)
                </button>
              </section>
            )}

            {/* میزبان */}
            <section id="host" className="scroll-mt-28 py-5 border-b">
              <h3 className="font-black text-base mb-4">میزبان</h3>
              {d.host ? (
                <div className="rounded-2xl border bg-card p-4">
                  <div className="flex items-center gap-4">
                    <span className="h-14 w-14 rounded-full bg-primary/10 text-primary grid place-items-center text-lg font-black overflow-hidden">
                      {d.host.photo ? (
                        <SmartImage src={d.host.photo} alt={d.host.name} className="h-14 w-14 object-cover rounded-full" eager={false} />
                      ) : d.host.name.slice(0, 1)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-black">
                        {d.host.name}
                        {d.host.verified && <BadgeCheck className="h-4 w-4 text-teal-600" />}
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">میزبان ویلاسنتو از {faDateTime(d.host.since)}</div>
                    </div>
                  </div>
                  {(d.hostStays?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const el = document.getElementById("host-stays");
                        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                        else toast.info("اقامتگاه دیگری از این میزبان ثبت نشده است");
                      }}
                      className="mt-3 w-full rounded-xl border px-3 py-2.5 text-xs font-black hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      مشاهده سایر اقامتگاه‌های میزبان
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed p-6 text-center text-xs text-muted-foreground">
                  اطلاعات میزبان این اقامتگاه ثبت نشده است.
                </div>
              )}
              {/* لنگر بخش اقامتگاه‌های میزبان برای پرش از کارت میزبان */}
              {hostSectionTitle && (d.hostStays?.length ?? 0) > 0 && <div id="host-stays" className="scroll-mt-28" />}
            </section>

            {/* اقامتگاه‌های مشابه */}
            {d.similar.length > 0 && (
              <section className="py-5 border-b">
                <h3 className="font-black text-base mb-4">اقامتگاه‌های مشابه</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {d.similar.slice(0, 6).map((s) => (
                    <SimilarStayCard key={s.id} stay={s} />
                  ))}
                </div>
                {/* «سایر اقامتگاه‌های مشابه» — لینک واقعی به نتایج همان مقصد */}
                {(d.region?.nameEn || d.province) && (
                  <div className="mt-4">
                    <h3 className="font-black text-base mb-3">سایر اقامتگاه‌های مشابه</h3>
                    <Link
                      href={d.region?.nameEn ? `/stay/${d.region.nameEn}` : "/stay"}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-foreground text-background text-xs font-black px-4 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {d.locationLabel ? `اقامتگاه‌های ${d.locationLabel}` : "مشاهده همه اقامتگاه‌ها"}
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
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
              ثبت درخواست رزرو
            </button>
          </div>
        </div>

        {/* شیت رزرو موبایل */}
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

        {/* گالری تمام‌صفحه */}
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

        {/* نقشه بزرگ‌تر */}
        <Dialog open={mapOpen} onOpenChange={setMapOpen}>
          <DialogContent className="w-[min(96vw,1100px)] max-w-none p-3 sm:p-5" dir="rtl">
            <DialogHeader>
              <DialogTitle>موقعیت اقامتگاه روی نقشه</DialogTitle>
              <DialogDescription>{d.locationLabel}{d.city && d.city !== d.locationLabel ? "، " + d.city : ""}</DialogDescription>
            </DialogHeader>
            {mapOpen && d.lat != null && d.lng != null && (
              <StayLocationMap lat={d.lat} lng={d.lng} price={d.basePrice} card={{ title: d.title, href: `/stay/${encodeURIComponent(d.slug || d.id)}`, image: d.images?.[0], price: d.basePrice, bedrooms: d.bedrooms, area: d.buildArea, capacity: d.capacity, rating: d.ratingAvg, reviewCount: d.reviewCount }} height="min(72vh,720px)" />
            )}
          </DialogContent>
        </Dialog>

        {/* راهنمای تقویم */}
        <Dialog open={legendOpen} onOpenChange={setLegendOpen}>
          <DialogContent className="max-w-sm" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-base">راهنمای تقویم</DialogTitle>
              <DialogDescription>ارقام به تومان می‌باشند</DialogDescription>
            </DialogHeader>
            <ul className="space-y-2.5 text-xs">
              <li className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg border text-[11px] font-black">۱۵</span>
                <span className="font-bold">روز آزاد — عدد زیر هر روز، نرخ همان شب است</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-primary-foreground text-[11px] font-black">۱۵</span>
                <span className="font-bold">روز انتخاب‌شده (ورود یا خروج)</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/15 text-[11px] font-black">۱۵</span>
                <span className="font-bold">شب‌های داخل بازه انتخابی</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg border text-[11px] font-black text-red-400 line-through">۱۵</span>
                <span className="font-bold">رزروشده یا مسدود — قابل انتخاب نیست</span>
              </li>
            </ul>
          </DialogContent>
        </Dialog>

        {/* ضمانت تحویل */}
        <Dialog open={guaranteeOpen} onOpenChange={setGuaranteeOpen}>
          <DialogContent className="max-w-lg" dir="rtl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-5 w-5 text-primary" /> {bookingGuaranteeFa.title}
              </DialogTitle>
              <DialogDescription className="sr-only">{bookingGuaranteeFa.paragraphs[0]}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-xs leading-7 text-muted-foreground">
              {bookingGuaranteeFa.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
              <ul className="space-y-2 rounded-xl border bg-muted/30 p-3">
                {bookingGuaranteeFa.points.map((point, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-primary mt-0.5 shrink-0" /> {point}
                  </li>
                ))}
              </ul>
              <button type="button" onClick={reportError} className="w-full rounded-xl bg-primary text-primary-foreground text-xs font-black py-2.5">
                گفتگو با پشتیبانی آنلاین
              </button>
            </div>
          </DialogContent>
        </Dialog>

        {/* راهنمای رزرو (پرسش و پاسخ) */}
        <Sheet open={guideOpen} onOpenChange={setGuideOpen}>
          <SheetContent side="left" className="w-[min(92vw,400px)] overflow-y-auto" dir="rtl">
            <SheetHeader className="pb-2">
              <SheetTitle className="text-base">پرسش و پاسخ رزرو</SheetTitle>
            </SheetHeader>
            <div className="space-y-2 pb-6">
              {bookingGuideFaqs.map((faq, i) => (
                <details key={i} className="group rounded-xl border bg-card overflow-hidden">
                  <summary className="flex items-center justify-between gap-2 px-3.5 py-3 text-xs font-black cursor-pointer list-none hover:bg-muted/50">
                    {faq.q}
                    <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="px-3.5 pb-3 text-[11px] leading-6 text-muted-foreground">{faq.a}</p>
                </details>
              ))}
            </div>
          </SheetContent>
        </Sheet>

        {/* مشاهده همه نظرات */}
        <Dialog open={reviewsOpen} onOpenChange={setReviewsOpen}>
          <DialogContent className="w-[min(96vw,760px)] max-w-none max-h-[85vh] overflow-y-auto" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-base">نظرات مهمانان ({faNum(d.reviewCount)} نظر)</DialogTitle>
              <DialogDescription>همه نظرات تأییدشده ثبت‌شده برای این اقامتگاه</DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              {d.reviews.map((rev) => (
                <ReviewCard key={rev.id} rev={rev} />
              ))}
            </div>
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

// ───────────── تب‌های چسبان بخش‌ها ─────────────

function StaySectionTabs({ active, onJump }: { active: string; onJump: (id: string) => void }) {
  return (
    <div className="sticky top-[57px] z-30 -mx-3 md:-mx-6 px-3 md:px-6 mt-4 bg-background/95 backdrop-blur border-y">
      <nav className="flex items-center gap-1 overflow-x-auto py-2" aria-label="بخش‌های صفحه اقامتگاه">
        {STAY_SECTION_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onJump(tab.id)}
            aria-current={active === tab.id ? "true" : undefined}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              active === tab.id
                ? "bg-primary/10 text-primary font-black"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

// ───────────── ردیف مشخصات ─────────────

function SpecRowLine({ row }: { row: StaySpecRow }) {
  return (
    <div className="flex items-start gap-2.5 text-xs">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted/60">
        <SpecIcon icon={row.icon} />
      </span>
      <div className="min-w-0">
        <div className="text-[10px] text-muted-foreground">{row.label}</div>
        <div className="font-black leading-5 break-words" dir={row.label === "کد اقامتگاه" ? "auto" : undefined}>{row.value}</div>
      </div>
    </div>
  );
}

// ───────────── گالری با اکشن شناور ─────────────

function StayGallery({
  images, title, favorited, favBusy, onToggleFav, onShare, onOpenAll,
}: {
  images: string[];
  title: string;
  favorited: boolean;
  favBusy: boolean;
  onToggleFav: () => void;
  onShare: () => void;
  onOpenAll: (index?: number) => void;
}) {
  if (!images.length) {
    return (
      <div className="mt-4 rounded-2xl border border-dashed bg-muted/40 p-10 text-center text-sm text-muted-foreground">
        تصویری برای این اقامتگاه ثبت نشده است.
      </div>
    );
  }
  const [main, ...rest] = images;
  return (
    <div className="mt-3 relative rounded-2xl overflow-hidden">
      {/* اکشن شناور (سبک ججیگا — بالای گالری سمت چپ) */}
      <div className="absolute left-3 top-3 z-10 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={onShare}
          aria-label="اشتراک‌گذاری اقامتگاه"
          className="grid h-9 w-9 place-items-center rounded-full bg-background/95 border shadow-sm hover:border-primary/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Share2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onToggleFav}
          disabled={favBusy}
          aria-label={favorited ? "حذف از علاقه‌مندی‌ها" : "افزودن به علاقه‌مندی‌ها"}
          aria-pressed={favorited}
          className={cn(
            "grid h-9 w-9 place-items-center rounded-full bg-background/95 border shadow-sm hover:border-primary/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            favorited && "text-red-600 border-red-200 bg-red-50",
          )}
        >
          <Heart className={cn("h-4 w-4", favorited && "fill-current")} />
        </button>
      </div>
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
          className="absolute bottom-4 left-4 z-10 flex items-center gap-1.5 rounded-xl bg-background/90 backdrop-blur border px-3.5 py-2 text-xs font-black hover:border-primary/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Images className="h-4 w-4" /> مشاهده همه {faNum(images.length)} تصویر
        </button>
      )}
    </div>
  );
}

// ───────────── کارت اقامتگاه میزبان ─────────────

function HostStayCard({ stay }: { stay: NonNullable<StayDetailT["hostStays"]>[number] }) {
  return (
    <Link
      href={`/stay/${encodeURIComponent(stay.slug || stay.id)}`}
      className="group flex gap-3 rounded-2xl border bg-card p-2.5 hover:border-primary/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="relative block h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-muted">
        {stay.image ? (
          <SmartImage src={stay.image} alt={stay.title} className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500" eager={false} />
        ) : (
          <span className="grid h-full w-full place-items-center text-muted-foreground"><Images className="h-5 w-5" /></span>
        )}
      </span>
      <span className="flex-1 min-w-0 py-0.5">
        <span className="block text-xs font-black line-clamp-1">{stay.title}</span>
        <span className="block text-[10px] text-muted-foreground mt-0.5 line-clamp-1">{similarSpecLine(stay)}</span>
        <span className="block text-[11px] mt-1.5">
          <span className="text-muted-foreground">هر شب از</span>{" "}
          <b className="text-primary">{compactFaPrice(stay.basePrice)}</b>{" "}
          <span className="text-muted-foreground">تومان</span>
        </span>
      </span>
    </Link>
  );
}

// ───────────── کارت اقامتگاه مشابه (سبک ججیگا) ─────────────

function SimilarStayCard({ stay }: { stay: StayDetailT["similar"][number] }) {
  return (
    <Link
      href={`/stay/${encodeURIComponent(stay.slug || stay.id)}`}
      className="group rounded-2xl border bg-card overflow-hidden hover:border-primary/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="relative block aspect-[4/3] overflow-hidden bg-muted">
        {stay.image ? (
          <SmartImage src={stay.image} alt={stay.title} className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500" eager={false} />
        ) : (
          <span className="grid h-full w-full place-items-center text-muted-foreground"><Images className="h-6 w-6" /></span>
        )}
        {stay.instantBooking && (
          <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white text-[10px] font-black px-2 py-0.5">
            <Zap className="h-3 w-3" /> رزرو فوری
          </span>
        )}
        <span className="absolute bottom-2 left-2 rounded-full bg-background/90 backdrop-blur px-2 py-0.5 text-[10px] font-black">
          از {compactFaPrice(stay.basePrice)} تومان
        </span>
      </span>
      <span className="block p-3">
        <span className="block text-xs font-black line-clamp-1">{stay.title}</span>
        {(stay.bedrooms || stay.buildArea || stay.capacity) ? (
          <span className="block text-[10px] text-muted-foreground mt-1 line-clamp-1">{similarSpecLine(stay)}</span>
        ) : (
          <span className="block text-[10px] text-muted-foreground mt-1 line-clamp-1">{stay.locationLabel}</span>
        )}
        {stay.reviewCount > 0 && (
          <span className="mt-1.5 flex items-center gap-1 text-[11px] font-bold">
            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
            {faNum(Math.round(stay.ratingAvg * 10) / 10)}
            <span className="text-muted-foreground font-bold">({faNum(stay.reviewCount)} نظر)</span>
          </span>
        )}
      </span>
    </Link>
  );
}

// ───────────── کارت نظر ─────────────

function ReviewCard({ rev }: { rev: StayDetailT["reviews"][number] }) {
  return (
    <article className="rounded-2xl border bg-card p-4">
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
  );
}

// ───────────── کارت رزرو (سبک ججیگا) ─────────────

function BookingCard({
  d, dates, setDates, guests, setGuests, minNights, quote, invalidRange, capacityWarning, book, bookingBusy,
  availabilityLoading, availabilityReady, availabilityError, retryAvailability, guestProfile, onGuestNameChange, onGuestPhoneChange,
  onOpenGuarantee, onOpenGuide, compact,
}: {
  d: StayDetailT;
  dates: { checkIn: string; checkOut: string };
  setDates: (v: { checkIn: string; checkOut: string }) => void;
  guests: Guests;
  setGuests: (g: Guests) => void;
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
  onOpenGuarantee: () => void;
  onOpenGuide: () => void;
  compact?: boolean;
}) {
  return (
    <div className="rounded-2xl border bg-card shadow-sm overflow-hidden">
      {/* نرخ هر شب از … */}
      <div className="p-4 border-b bg-gradient-to-l from-primary/5 to-transparent">
        <span className="text-[10px] text-muted-foreground">نرخ هر شب از</span>
        <div className="text-lg font-black text-primary leading-6">
          {money(d.basePrice)} <span className="text-[10px] font-bold text-muted-foreground">تومان</span>
        </div>
        {d.weekendPrice > d.basePrice && (
          <div className="text-[10px] text-muted-foreground">پنجشنبه و جمعه: {compactFaPrice(d.weekendPrice)} تومان</div>
        )}
      </div>

      <div className="p-4">
        {/* تاریخ سفر — کلیک به بخش «تقویم / نرخ» می‌پرد */}
        <div className="rounded-xl border p-3">
          <div className="text-xs font-black flex items-center gap-1.5 mb-2.5"><CalendarDays className="h-4 w-4 text-primary" /> تاریخ سفر</div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => scrollToSection("calendar")}
              className="rounded-lg border px-2.5 py-2 text-right hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label="انتخاب تاریخ ورود — پرش به تقویم"
            >
              <span className="block text-[10px] text-muted-foreground">تاریخ ورود</span>
              <span className="block text-[11px] font-black">{dates.checkIn ? faDateFa(dates.checkIn) : "انتخاب کنید"}</span>
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("calendar")}
              className="rounded-lg border px-2.5 py-2 text-right hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label="انتخاب تاریخ خروج — پرش به تقویم"
            >
              <span className="block text-[10px] text-muted-foreground">تاریخ خروج</span>
              <span className="block text-[11px] font-black">{dates.checkOut ? faDateFa(dates.checkOut) : "انتخاب کنید"}</span>
            </button>
          </div>
          {dates.checkIn && dates.checkOut && (
            <p className="text-[10px] text-muted-foreground mt-2">{faNum(nightsBetween(dates.checkIn, dates.checkOut))} شب اقامت انتخاب شده است</p>
          )}
        </div>

        {/* تعداد نفرات — قاعده واقعی: کودکان هم در ظرفیت شمرده می‌شوند */}
        <div className="mt-3 rounded-xl border bg-muted/40 p-2.5">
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

        {/* وضعیت تقویم */}
        {availabilityLoading && !compact && (
          <p className="mt-3 text-[11px] text-muted-foreground flex items-center gap-1.5" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> در حال دریافت ظرفیت و قیمت واقعی شب‌ها…
          </p>
        )}
        {availabilityError && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-center space-y-1.5" role="alert">
            <p className="text-[11px] font-bold text-red-700">دریافت تقویم اقامتگاه ناموفق بود.</p>
            <button type="button" onClick={retryAvailability} className="rounded-lg bg-red-700 text-white text-[11px] font-bold px-3 py-1.5">تلاش مجدد</button>
          </div>
        )}

        {/* ریز قیمت */}
        {quote && (
          <div className="mt-3 rounded-xl border bg-background p-3 text-xs space-y-1.5">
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
          {availabilityLoading ? "در حال دریافت تقویم…" : availabilityError ? "تقویم در دسترس نیست" : !dates.checkIn || !dates.checkOut ? "ابتدا تاریخ ورود و خروج را انتخاب کنید" : d.instantBooking ? "رزرو فوری اقامتگاه" : "ثبت درخواست رزرو"}
        </button>
        {/* ثبت درخواست رایگان است — طبق جریان واقعی رزرو (پرداخت پس از ثبت کد رزرو) */}
        <p className="text-center text-[11px] text-muted-foreground mt-2 flex items-center justify-center gap-1">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          ثبت درخواست رایگان است؛ پرداخت پس از صدور کد رزرو
        </p>
        {!dates.checkIn && (
          <p className="text-center text-[11px] text-muted-foreground mt-1">برای دیدن قیمت دقیق، تاریخ اقامت را انتخاب کنید</p>
        )}

        {/* ضمانت تحویل + راهنمای رزرو (دو دکمه اطلاعاتی ججیگا) */}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenGuarantee}
            className="rounded-xl border px-2 py-2 text-[11px] font-black flex items-center justify-center gap-1.5 hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-primary" /> ضمانت تحویل
          </button>
          <button
            type="button"
            onClick={onOpenGuide}
            className="rounded-xl border px-2 py-2 text-[11px] font-black flex items-center justify-center gap-1.5 hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <CircleHelp className="h-3.5 w-3.5 text-primary" /> راهنمای رزرو
          </button>
        </div>
      </div>
    </div>
  );
}

/** نمایش شمسی کوتاه تاریخ (تاریخ ورود/خروج کارت رزرو) — isoToJalaliStr is dash-separated (L2 audit fix) */
function faDateFa(iso: string): string {
  const j = isoToJalaliStr(iso);
  if (!j) return "—";
  const [y, m, d] = j.split("-");
  return `${faNum(Number(y))}/${faNum(Number(m))}/${faNum(Number(d))}`;
}

export function StayDetailViewFallback({ message }: { message: string }) {
  return <div className="mx-auto max-w-7xl px-4 py-16"><EmptyState icon={<ArrowLeft className="h-8 w-8" />} title="اقامتگاه یافت نشد" desc={message} /></div>;
}
