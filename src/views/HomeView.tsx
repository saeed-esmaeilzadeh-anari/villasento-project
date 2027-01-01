"use client";

import { useQuery } from "@tanstack/react-query";
import Image from "next/image";
import { api } from "@/lib/api";
import type { PropertyCardT } from "@/lib/api";
import { HomeSearch } from "@/components/site/HomeSearch";
import { PropertyCard } from "@/components/site/PropertyCard";
import { ErrorState } from "@/components/site/misc";
import VilasentoFreeAdBanner from "@/components/site/VilasentoFreeAdBanner";
import { useSeo, organizationJsonLd, faqJsonLd } from "@/lib/seo";
import { faNum, BRAND, TRANSACTION_TYPE_LABELS, telHref } from "@/lib/fa";
import { cityNameToSlug } from "@/lib/placeSlug";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Skeleton } from "@/components/ui/skeleton";
import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
} from "@/components/ui/accordion";
import {
  TreePine, Building, Home as HomeIcon, FileCheck, Users, Search, GitCompareArrows, KeyRound,
  Phone, ArrowLeft, Star, MapPin, Landmark, Newspaper, BadgeCheck, ChevronLeft,
  PlusCircle, Sparkles, CalendarDays,
} from "lucide-react";
import { Link } from "@/lib/router";
import { MobileBottomNav } from "@/components/site/MobileBottomNav";

type HomeData = {
  latest: PropertyCardT[];
  featured: PropertyCardT[];
  mostViewed: PropertyCardT[];
  banners: { id: string; title: string; imageUrl: string; link: string | null; position: string }[];
  articles: { id: string; title: string; slug: string; excerpt: string; coverUrl: string | null; publishedAt: string | null; viewCount: number }[];
  faqs: { id: string; question: string; answer: string }[];
  byType: { type: string; count: number }[];
  byTransactionType: { tt: string; count: number }[];
  cities?: { name: string; count: number }[];
  mainRegions?: { id: string; name: string; slug: string; typeLabel: string; count: number; lat: number | null; lng: number | null; geoStatus: string }[];
  demoMode?: boolean;
  social: { label: string; url: string }[];
  site: { name: string; tagline: string; supportPhone: string; email: string; address: string };
};

const SERVICES = [
  { icon: Search, title: "جستجوی دقیق", desc: "نوع معامله، محدوده، قیمت و متراژ را مشخص کنید تا گزینه‌ها را متناسب با نیازتان پیدا کنید." },
  { icon: FileCheck, title: "جزئیات قابل مقایسه", desc: "مشخصات ثبت‌شده هر ملک را کنار هم ببینید و انتخاب آگاهانه‌تری داشته باشید." },
  { icon: GitCompareArrows, title: "مقایسه ملک‌ها", desc: "چند گزینه را به فهرست مقایسه اضافه کنید و تفاوت مشخصاتشان را یکجا بررسی کنید." },
  { icon: Users, title: "درخواست بازدید", desc: "برای پیگیری ملک موردنظرتان، درخواست بازدید را از صفحه همان آگهی ثبت کنید." },
];

const DESTINATION_IMAGES = [
  "/villas/villa1.jpg",
  "/villas/villa2.jpg",
  "/villas/villa3.jpg",
  "/villas/villa4.jpg",
  "/villas/villa5.jpg",
] as const;

const HOME_CATEGORIES = [
  { title: "اجاره روزانه ویلا و باغ‌ویلا", description: "انتخاب تاریخ، تعداد نفرات و مشاهده قیمت هر شب", icon: CalendarDays, href: "/stay" },
  { title: "رهن و اجاره ماهانه", description: "بررسی مبلغ ودیعه و اجاره ماهانه ویلا", icon: KeyRound, href: "/l/rent-villa" },
  { title: "خرید ویلا و باغ‌ویلا", description: "مشاهده آگهی‌های خرید ویلا و باغ‌ویلا", icon: HomeIcon, href: "/l/buy-villa" },
];

export function HomeView() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["home"],
    queryFn: () => api.get<HomeData>("/api/home"),
    staleTime: 5 * 60 * 1000,
  });
  // keep cached content visible on a failed background refetch — the error
  // banner only replaces the page when there is no data at all
  const homeFailed = isError && !data;

  useSeo({
    title: "ویلاسنتو | خرید ویلا، اجاره روزانه و رهن و اجاره ماهانه",
    description: "برای خرید ویلا، رهن و اجاره ماهانه یا رزرو روزانه اقامتگاه، آگهی‌ها و ویلاهای ثبت‌شده در ویلاسنتو را با جستجوی هدفمند بررسی کنید.",
    path: "/",
    jsonLd: organizationJsonLd(data?.site.supportPhone, data?.site.address),
    jsonLdExtra: data?.faqs?.length
      ? [{ id: "vs-jsonld-faq", data: faqJsonLd(data.faqs.map((f) => ({ question: f.question, answer: f.answer }))) }]
      : [],
  });

  const banners = (position: string) => data?.banners.filter((b) => b.position === position) ?? [];
  const topBanner = banners("HOME_TOP")[0];

  return (
    <div className="vs-home-page min-h-0">
      <MobileBottomNav />
      {/* ═══════════ Hero — cinematic garden villa ═══════════ */}
      <section className="vs-home-hero relative isolate min-h-[30rem] overflow-hidden bg-[var(--forest-deep)] md:min-h-[37rem]">
        {/* background photo (decorative, fixed asset in /public) */}
        <div className="absolute inset-0" aria-hidden>
          <Image
            src="/images/home/hero-villa.jpg"
            alt=""
            fill
            priority
            sizes="100vw"
            className="object-cover"
          />
          <div className="vs-hero-shade" />
          <div className="vs-hero-light" />
          <div className="vs-hero-axes" aria-hidden="true" />
          <svg className="vs-hero-leaves" viewBox="0 0 220 130"><ellipse cx="20" cy="18" rx="26" ry="9" transform="rotate(35 20 18)" /><ellipse cx="62" cy="12" rx="26" ry="9" transform="rotate(-20 62 12)" /><ellipse cx="96" cy="34" rx="26" ry="9" transform="rotate(28 96 34)" /><ellipse cx="44" cy="48" rx="26" ry="9" transform="rotate(70 44 48)" /><ellipse cx="140" cy="14" rx="26" ry="9" transform="rotate(5 140 14)" /><ellipse cx="18" cy="76" rx="26" ry="9" transform="rotate(-40 18 76)" /><ellipse cx="84" cy="66" rx="26" ry="9" transform="rotate(48 84 66)" /><ellipse cx="172" cy="30" rx="26" ry="9" transform="rotate(40 172 30)" /><ellipse cx="52" cy="104" rx="26" ry="9" transform="rotate(15 52 104)" /><ellipse cx="120" cy="52" rx="26" ry="9" transform="rotate(-35 120 52)" /></svg>
        </div>

        <div className="relative z-10 mx-auto flex min-h-[30rem] max-w-7xl items-center px-4 py-12 md:min-h-[37rem] md:py-16">
          <div className="vs-home-hero-copy max-w-3xl text-right">
            <span className="vs-glass inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold text-white md:text-sm">
              <Sparkles className="h-4 w-4 text-gold-bright" />
              برای انتخابی که به آن دل می‌بندید
            </span>

            {/* size/leading come from .vs-home-hero-copy h1 clamp in globals.css — single source (D8 audit fix) */}
            <h1 className="mt-5 max-w-2xl text-balance font-black text-white [text-shadow:0_2px_18px_rgb(10_40_22/0.55)]">
              اقامت رویایی شما، <span className="text-gold-bright">از اینجا آغاز می‌شود</span>
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-8 text-white/90 [text-shadow:0_1px_10px_rgb(10_40_22/0.5)] md:text-lg">
              برای خرید ویلا، اجاره ماهانه یا تجربه اقامتی متفاوت، گزینه‌های ثبت‌شده در ویلاسنتو را با خیال آسوده بررسی کنید.
            </p>

            <div className="mt-7 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
              <Link
                to="/new-listing"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gold px-6 py-3 text-sm font-black text-white shadow-lg transition-all hover:-translate-y-0.5 hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--forest-deep)] md:text-base"
              >
                <PlusCircle className="h-5 w-5" />
                معرفی ملک یا اقامتگاه
              </Link>
              <Link
                to="/search"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/35 bg-white/10 px-6 py-3 text-sm font-black text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white md:text-base"
              >
                <Search className="h-5 w-5" />
                جستجوی ملک‌ها
              </Link>
            </div>
          </div>
        </div>
      </section>

      <div id="home-search" className="vs-home-search relative z-10 mx-auto -mt-8 max-w-7xl px-4 md:-mt-12">
        <HomeSearch />
      </div>

      {/* Daily rental is a primary product path, not a secondary subsection. */}
      <section className="vs-daily-stay-wrap mx-auto max-w-7xl px-4 pt-7" aria-labelledby="daily-stay-title">
        <div className="relative isolate min-h-[18rem] overflow-hidden rounded-3xl bg-[var(--forest-deep)] shadow-xl md:min-h-[20rem]">
          <div className="absolute inset-0" aria-hidden="true">
            <Image
              src="/images/home/hero-villa.jpg"
              alt=""
              fill
              sizes="(max-width: 1280px) 100vw, 1280px"
              className="object-cover"
            />
            <div className="absolute inset-0 bg-[linear-gradient(100deg,rgba(13,42,32,0.28)_0%,rgba(13,42,32,0.88)_62%,rgba(13,42,32,0.97)_100%)]" />
          </div>
          <div className="relative z-10 max-w-4xl px-5 py-8 text-white md:px-9 md:py-10">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold">
              <CalendarDays className="h-4 w-4 text-gold-bright" />
              رزرو آنلاین با تقویم شمسی
            </span>
            <h2 id="daily-stay-title" className="mt-4 text-2xl font-black leading-relaxed md:text-3xl">
              اجاره روزانه ویلا و باغ‌ویلا، ساده و شفاف
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-8 text-white/90 md:text-base">
              مقصد، تاریخ ورود و خروج و تعداد نفرات را انتخاب کنید؛ قیمت هر شب، ظرفیت، امکانات و وضعیت اقامتگاه را پیش از ثبت رزرو بررسی کنید.
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <a href="/stay" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-gold px-5 py-3 text-sm font-black text-white shadow-lg transition hover:-translate-y-0.5 hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                مشاهده ویلاهای قابل رزرو
                <ArrowLeft className="h-4 w-4" />
              </a>
              <a href="/host/stays" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/35 bg-white/10 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <PlusCircle className="h-4 w-4" />
                ثبت اقامتگاه
              </a>
            </div>
            <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-white/85">
              <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 text-gold-bright" /> تاریخ ورود و خروج شمسی</span>
              <span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5 text-gold-bright" /> انتخاب تعداد مهمانان</span>
              <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-gold-bright" /> مشاهده موقعیت و امکانات</span>
            </div>
          </div>
        </div>
      </section>

      <div className="vs-home-discovery mx-auto max-w-7xl px-4 pt-12 pb-7">
        <section>
          <SectionTitle title="مسیر موردنظر خود را انتخاب کنید" desc="اجاره روزانه، رهن و اجاره ماهانه یا خرید ویلا" />
          <div className="mt-5 grid gap-3 md:grid-cols-3">
            {HOME_CATEGORIES.map(({ title, description, icon: Icon, href }) => (
              <a
                key={href}
                href={href}
                className="group flex min-h-32 items-start gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-sm transition-all hover:-translate-y-1 hover:border-primary/30 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gold-soft text-gold transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block font-bold text-sm text-foreground">{title}</span>
                  <span className="mt-1 block text-xs leading-6 text-muted-foreground">{description}</span>
                  <span className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary">
                    مشاهده <ChevronLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-1" />
                  </span>
                </span>
              </a>
            ))}
          </div>
        </section>
      </div>

      {/* ── top banner (CMS-managed — unchanged) ── */}
      {topBanner && (
        <section className="mx-auto max-w-7xl px-4 mt-4">
          <a href={topBanner.link ?? "#"} className="block rounded-2xl overflow-hidden border group relative h-28 md:h-40">
            <img src={topBanner.imageUrl} alt={topBanner.title} fetchPriority="high" decoding="async" className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform duration-500" />
            <span className="absolute bottom-3 right-3 rounded-lg bg-black/55 text-white text-xs px-3 py-1.5">{topBanner.title}</span>
          </a>
        </section>
      )}

      <div className="vs-home-sections mx-auto max-w-7xl px-4 py-10 space-y-14">
        {/* ── error state: /api/home failed and nothing is cached (C1 audit fix) ── */}
        {homeFailed && (
          <ErrorState
            title="محتوای صفحه بارگیری نشد"
            desc="در دریافت آگهی‌ها و بخش‌های صفحهٔ اصلی مشکلی پیش آمد. اتصال خود را بررسی کنید و دوباره تلاش کنید."
            onRetry={() => void refetch()}
          />
        )}

        {/* ── main regions (جاده سنتو / رضویه / ناظریه / چهارفصل) — real DB data ── */}
        {!!data?.mainRegions?.length && (
          <section>
            <SectionTitle
              title="محدوده‌های اصلی ویلاسنتو"
              desc="تخصص ما در املاک جاده سنتو (جاده قدیم قوچان)، رضویه، ناظریه، چهارفصل و روستاهای اطراف مشهد است"
              icon={<MapPin className="h-5 w-5 text-gold" />}
              link="/search"
            />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mt-5">
              {data.mainRegions.map((r, index) => (
                <a
                  key={r.id}
                  href={`/region/${r.slug}`}
                  className="vs-destination-card group relative isolate min-h-44 overflow-hidden rounded-2xl border border-white/10 bg-[var(--forest-deep)] p-4 text-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                >
                  <Image src={DESTINATION_IMAGES[index % DESTINATION_IMAGES.length]} alt="" fill sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw" className="absolute inset-0 z-0 object-cover transition-transform duration-700 group-hover:scale-105" />
                  <span className="absolute inset-0 z-[1] bg-gradient-to-t from-[#09251e]/95 via-[#09251e]/45 to-[#09251e]/10" aria-hidden="true" />
                  <div className="relative z-10 flex h-full min-h-36 flex-col justify-end">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-black text-base">املاک {r.name}</h3>
                      <span className="rounded-full border border-white/20 bg-black/25 px-2.5 py-1 text-xs font-bold text-white/90 backdrop-blur">{r.typeLabel}</span>
                    </div>
                    <p className="mt-1.5 text-xs text-white/80">
                      {r.count > 0 ? `${faNum(r.count)} آگهی فعال در این محدوده` : "مشاهده محدوده و آگهی‌ها"}
                    </p>
                    <span className="mt-2.5 inline-flex items-center gap-1 text-xs font-bold text-gold-bright">
                      مشاهده آگهی‌ها <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-1" />
                    </span>
                  </div>
                </a>
              ))}
            </div>
          </section>
        )}

        {/* ── Featured ── */}
        <ListingRow
          title="املاک ویژه و پیشنهادی"
          icon={<Star className="h-5 w-5 text-gold" />}
          link="/search?featured=1"
          items={data?.featured}
          isLoading={isLoading && !homeFailed}
        />

        {/* ── Latest ── */}
        <ListingRow
          title="جدیدترین آگهی‌ها"
          icon={<Newspaper className="h-5 w-5 text-primary" />}
          link="/search"
          items={data?.latest}
          isLoading={isLoading && !homeFailed}
        />

        {/* ── mid banner (CMS-managed — unchanged) ── */}
        {banners("HOME_MID").map((b) => (
          <a key={b.id} href={b.link ?? "#"} className="block rounded-2xl overflow-hidden border group h-24 md:h-36">
            <img src={b.imageUrl} alt={b.title} loading="lazy" className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform duration-500" />
          </a>
        ))}

        {/* ── Most viewed ── */}
        <ListingRow
          title="املاک پربازدید"
          icon={<BadgeCheck className="h-5 w-5 text-primary" />}
          link="/search?sort=MOST_VIEWED"
          items={data?.mostViewed}
          isLoading={isLoading && !homeFailed}
        />

        {/* ── cities (internal linking + local SEO) ── */}
        {!!data?.cities?.length && (
          <section>
            <SectionTitle title="املاک در شهرها" desc="فهرست آگهی‌های هر شهر را ببینید" />
            <div className="flex flex-wrap gap-2 mt-5">
              {data.cities.map((c) => (
                <a key={c.name} href={`/city/${cityNameToSlug(c.name)}`} className="rounded-full border bg-card px-4 py-2 text-xs font-bold text-muted-foreground hover:text-gold hover:border-gold/50 transition-colors">
                  املاک {c.name} <span className="opacity-60">({faNum(c.count)})</span>
                </a>
              ))}
            </div>
          </section>
        )}

        {/* ── Services ── */}
        <section>
          <SectionTitle title="ابزارهای انتخاب و پیگیری" desc="امکاناتی برای پیدا کردن و بررسی ملک موردنظرتان" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mt-5">
            {SERVICES.map((s) => (
              <Card key={s.title} className="border hover:border-gold/50 transition-colors">
                <CardContent className="p-5">
                  <span className="rounded-xl bg-gold-soft text-gold p-2.5 inline-grid place-items-center mb-3 border border-gold/25"><s.icon className="h-5 w-5" /></span>
                  <h3 className="font-bold text-sm">{s.title}</h3>
                  <p className="text-xs text-muted-foreground leading-6 mt-1.5">{s.desc}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* ── Free listing CTA — premium banner ── */}
        <VilasentoFreeAdBanner />

        {/* ── Agents ── */}
        <AgentsSection />

        {/* ── Articles ── */}
        <section>
          <SectionTitle title="مقالات و راهنمای خرید و اجاره" icon={<Newspaper className="h-5 w-5 text-primary" />} link="/articles" />
          <div className="grid gap-4 md:grid-cols-3 mt-5">
            {isLoading && !homeFailed
              ? [1, 2, 3].map((i) => <Skeleton key={i} className="h-48 rounded-2xl" />)
              : (data?.articles ?? []).map((a) => (
                  <Link key={a.id} to={`/article/${a.slug}`} className="group rounded-2xl border bg-card overflow-hidden hover:border-gold/50 hover:shadow-md transition-all">
                    <div className="aspect-[16/9] bg-muted overflow-hidden">
                      {a.coverUrl && <img src={a.coverUrl} alt={a.title} loading="lazy" className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500" />}
                    </div>
                    <div className="p-4">
                      <h3 className="font-bold text-sm leading-6 line-clamp-2 group-hover:text-gold transition-colors">{a.title}</h3>
                      <p className="text-xs text-muted-foreground line-clamp-2 mt-1.5 leading-5">{a.excerpt}</p>
                    </div>
                  </Link>
                ))}
          </div>
        </section>

        {data?.byTransactionType.some((item) => item.count > 0) && (
          <section className="rounded-3xl bg-[var(--forest-deep)] p-6 text-white shadow-lg md:p-9">
            <div className="[&_h2]:text-white [&_p]:text-white/70">
              <SectionTitle title="آگهی‌های منتشرشده بر اساس معامله" desc="تعداد آگهی‌های فعال بر اساس اطلاعات ثبت‌شده در ویلاسنتو" />
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {data.byTransactionType.filter((item) => item.count > 0).map((item) => (
                <Link
                  key={item.tt}
                  to={`/search?tt=${encodeURIComponent(item.tt)}`}
                  className="rounded-2xl border border-white/15 bg-white/5 p-4 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-bright"
                >
                  <span className="block text-2xl font-black text-gold-bright">{faNum(item.count)}</span>
                  <span className="mt-1 block text-xs font-bold text-white/85">{TRANSACTION_TYPE_LABELS[item.tt] ?? item.tt}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* ── About (real content) ── */}
        <section className="max-w-4xl">
          <SectionTitle title="درباره ویلاسنتو" />
          <div className="text-sm leading-8 text-muted-foreground mt-4 space-y-3">
            <p>
              ویلاسنتو (VillaSento) پلتفرم آنلاین املاک تفریحی و مسکونی برای خرید و فروش، رهن کامل و رهن و اجاره باغ، ویلا، باغ‌ویلا، خانه ویلایی و آپارتمان است؛ با تمرکز تخصصی بر محدوده جاده سنتو (جاده قدیم قوچان)، رضویه، ناظریه، چهارفصل و روستاهای اطراف مشهد. هدف ما ساده‌تر و مطمئن‌تر کردن مسیر معامله ملک است؛ از جستجوی دقیق با فیلترهای قیمت، متراژ و امکانات تا تماس مستقیم با مالک یا مشاور و ثبت درخواست بازدید آنلاین.
            </p>
            <p>
              جزئیات هر ملک را بررسی کنید و برای خرید یا اجاره ماهانه از صفحات <a className="text-primary hover:underline" href="/l/buy-villa">خرید ویلا</a> و <a className="text-primary hover:underline" href="/l/rent-villa">رهن و اجاره ماهانه ویلا</a> استفاده کنید. برای اقامت کوتاه‌مدت نیز وارد بخش <a className="text-primary hover:underline" href="/stay">اجاره روزانه ویلا و رزرو آنلاین اقامتگاه</a> شوید؛ مسیر اجاره روزانه از معاملات ماهانه جداست.
            </p>
          </div>
        </section>

        {/* ── FAQs ── */}
        {!!data?.faqs.length && (
          <section className="max-w-3xl mx-auto">
            <SectionTitle title="سؤالات متداول" desc="پاسخ پرتکرارترین پرسش‌های شما" />
            <Accordion type="single" collapsible className="mt-5">
              {data.faqs.map((f) => (
                <AccordionItem key={f.id} value={f.id}>
                  <AccordionTrigger className="text-sm font-bold text-right">{f.question}</AccordionTrigger>
                  <AccordionContent className="text-sm text-muted-foreground leading-7">{f.answer}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </section>
        )}

        {/* ── Contact CTA ── */}
        <section className="rounded-3xl border bg-card p-8 flex flex-col md:flex-row items-center justify-between gap-5">
          <div>
            <h3 className="font-black text-lg">مشاوره رایگان معامله</h3>
            <p className="text-sm text-muted-foreground mt-1.5 leading-6">
              برای پرسش درباره خرید، فروش، رهن و اجاره، با ویلاسنتو در ارتباط باشید.
            </p>
          </div>
          <div className="flex gap-2">
            {data?.site.supportPhone && (
              <Button size="lg" asChild>
                <a href={telHref(data.site.supportPhone)}>
                  <Phone className="h-4 w-4" /> {faNum(data.site.supportPhone)}
                </a>
              </Button>
            )}
            <Button size="lg" variant="outline" asChild>
              <Link to="/page/contact">تماس با ما</Link>
            </Button>
          </div>
        </section>

        {/* ── bottom banner (CMS-managed — unchanged) ── */}
        {banners("HOME_BOTTOM").map((b) => (
          <a key={b.id} href={b.link ?? "#"} className="block rounded-2xl overflow-hidden border group h-24 md:h-36">
            <img src={b.imageUrl} alt={b.title} loading="lazy" className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform duration-500" />
          </a>
        ))}
      </div>
    </div>
  );
}

function SectionTitle({ title, desc, icon, link }: { title: string; desc?: string; icon?: React.ReactNode; link?: string }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div>
        <h2 className="text-lg md:text-xl font-black flex items-center gap-2.5">
          <span className="w-1 h-6 rounded-full bg-gold shrink-0" aria-hidden />
          {icon}
          {title}
        </h2>
        {desc && <p className="text-xs text-muted-foreground mt-1.5">{desc}</p>}
      </div>
      {link && (
        <Link to={link} className="text-xs font-bold text-primary hover:underline flex items-center gap-1 shrink-0">
          مشاهده همه <ArrowLeft className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}

function ListingRow({ title, icon, link, items, isLoading }: {
  title: string; icon: React.ReactNode; link: string;
  items?: PropertyCardT[]; isLoading: boolean;
}) {
  if (!isLoading && !items?.length) return null;
  return (
    <section>
      <SectionTitle title={title} icon={icon} link={link} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 mt-5">
        {isLoading
          ? [1, 2, 3, 4].map((i) => (
              <div key={i} className="rounded-2xl border bg-card overflow-hidden">
                <Skeleton className="aspect-[4/3] rounded-none" />
                <div className="p-4 space-y-2">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-4 w-1/3" />
                </div>
              </div>
            ))
          : (items ?? []).map((p) => <PropertyCard key={p.id} p={p} />)}
      </div>
    </section>
  );
}

function AgentsSection() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["agents-home"],
    queryFn: () => api.get<{ items: { id: string; name: string; agencyName: string | null; bio: string | null; photoUrl: string | null; verified: boolean; listingsCount: number }[] }>("/api/agents"),
  });
  // secondary section: quiet degradation on error, skeleton while loading (no CLS)
  if (isError) return null;
  if (isLoading) {
    return (
      <section role="status" aria-label="در حال بارگیری مشاوران املاک">
        <SectionTitle title="مشاوران املاک ویلاسنتو" desc="اطلاعات و آگهی‌های مشاوران حاضر در ویلاسنتو" icon={<Users className="h-5 w-5 text-primary" />} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 mt-5">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}
        </div>
      </section>
    );
  }
  if (!data?.items.length) return null;
  return (
    <section>
      <SectionTitle title="مشاوران املاک ویلاسنتو" desc="اطلاعات و آگهی‌های مشاوران حاضر در ویلاسنتو" icon={<Users className="h-5 w-5 text-primary" />} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 mt-5">
        {data.items.slice(0, 3).map((a) => (
          <Card key={a.id} className="hover:border-gold/50 transition-colors">
            <CardContent className="p-5 flex items-start gap-3">
              <span className="w-12 h-12 rounded-full bg-primary/10 text-primary grid place-items-center font-black shrink-0 overflow-hidden">
                {a.photoUrl ? <img src={a.photoUrl} alt={a.name} className="h-full w-full object-cover" /> : a.name.slice(0, 1)}
              </span>
              <div className="min-w-0">
                <div className="font-bold text-sm flex items-center gap-1.5">
                  {a.name}
                  {a.verified && <BadgeCheck className="h-4 w-4 text-gold" />}
                </div>
                {a.agencyName && <div className="text-xs text-muted-foreground mt-0.5">{a.agencyName}</div>}
                {a.bio && <p className="text-xs text-muted-foreground mt-1.5 line-clamp-2 leading-5">{a.bio}</p>}
                <div className="text-xs text-primary font-bold mt-1.5 flex items-center gap-1">
                  <ChevronLeft className="h-3 w-3" /> {faNum(a.listingsCount)} آگهی فعال
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
