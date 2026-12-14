"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { PropertyCardT } from "@/lib/api";
import { SearchBox } from "@/components/site/SearchBox";
import { PropertyCard } from "@/components/site/PropertyCard";
import VilasentoFreeAdBanner from "@/components/site/VilasentoFreeAdBanner";
import { useSeo, organizationJsonLd, faqJsonLd } from "@/lib/seo";
import { faNum, BRAND, TRANSACTION_TYPE_LABELS, PROPERTY_TYPE_LABELS } from "@/lib/fa";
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
  TreePine, Building, Home as HomeIcon, ShieldCheck, FileCheck, Users, Search,
  Phone, ArrowLeft, Star, MapPin, Landmark, Newspaper, BadgeCheck, ChevronLeft,
  PlusCircle, Sparkles,
} from "lucide-react";
import { Link } from "@/lib/router";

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
  stats: Record<string, number>;
  social: { label: string; url: string }[];
  site: { name: string; tagline: string; supportPhone: string; email: string; address: string };
};

const TYPE_META: Record<string, { icon: typeof HomeIcon; desc: string }> = {
  GARDEN: { icon: TreePine, desc: "باغ‌های تفریحی و کشاورزی با سند معتبر" },
  VILLA: { icon: HomeIcon, desc: "ویلاهای مدرن و سنتی در بهترین مناطق" },
  GARDEN_VILLA: { icon: Building, desc: "ترکیب باغ و ویلا برای زندگی و سرمایه‌گذاری" },
  HOUSE: { icon: HomeIcon, desc: "خانه‌های ویلایی مسکونی" },
  APARTMENT: { icon: Building, desc: "آپارتمان‌های مسکونی رهن و اجاره" },
  LAND: { icon: Landmark, desc: "زمین و کلنگی با پتانسیل ساخت" },
};

const SERVICES = [
  { icon: ShieldCheck, title: "آگهی‌های تأییدشده", desc: "هر آگهی پیش از انتشار توسط کارشناسان بررسی می‌شود تا اطلاعات تماس، تصاویر و قیمت واقعی باشند." },
  { icon: FileCheck, title: "شفافیت سند", desc: "نوع سند، متراژ و سال ساخت در هر آگهی به‌صورت استاندارد درج می‌شود تا با خیال راحت مقایسه کنید." },
  { icon: Users, title: "مشاوران معتمد", desc: "مشاوران املاک دارای پروانه فعال با سابقه تأییدشده؛ درخواست بازدید شما به کارشناس مربوطه تخصیص می‌یابد." },
  { icon: Search, title: "جستجوی هوشمند", desc: "فیلترهای دقیق نوع معامله، قیمت، متراژ و امکانات — همه فیلترها سمت سرور اعمال می‌شوند." },
];

export function HomeView() {
  const { data, isLoading } = useQuery({
    queryKey: ["home"],
    queryFn: () => api.get<HomeData>("/api/home"),
    staleTime: 5 * 60 * 1000,
  });

  useSeo({
    title: "ویلاسنتو | خرید، فروش، رهن و اجاره باغ، ویلا و باغ‌ویلا",
    description: "مرجع تخصصی املاک تفریحی و مسکونی؛ آگهی‌های تأییدشده فروش، رهن کامل، رهن و اجاره باغ، ویلا و باغ‌ویلا با مشاوران معتمد و درخواست بازدید آنلاین.",
    path: "/",
    jsonLd: organizationJsonLd(data?.site.supportPhone ?? "09356966365", data?.site.address ?? "تهران"),
    jsonLdExtra: data?.faqs?.length
      ? [{ id: "vs-jsonld-faq", data: faqJsonLd(data.faqs.map((f) => ({ question: f.question, answer: f.answer }))) }]
      : [],
  });

  const banners = (position: string) => data?.banners.filter((b) => b.position === position) ?? [];
  const typeCount = (t: string) => data?.byType.find((x) => x.type === t)?.count ?? 0;
  const topBanner = banners("HOME_TOP")[0];

  return (
    <div className="min-h-0">
      {/* ═══════════ Hero — cinematic garden villa ═══════════ */}
      <section className="relative overflow-hidden">
        {/* background photo (decorative, fixed asset in /public) */}
        <div className="absolute inset-0" aria-hidden>
          <img
            src="/images/home/hero-villa.jpg"
            alt=""
            fetchPriority="high"
            decoding="async"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 vs-veil" />
          <div className="absolute inset-x-0 top-0 h-24 vs-veil-top" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 pt-14 pb-12 md:pt-20 md:pb-16 text-center">
          <span className="vs-glass inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs md:text-sm font-bold text-white">
            <Sparkles className="h-4 w-4 text-gold-bright" />
            سامانه تخصصی املاک تفریحی و مسکونی
          </span>

          <h1 className="mt-5 text-[26px] leading-[1.5] md:text-5xl md:leading-[1.4] font-black text-white [text-shadow:0_2px_18px_rgb(10_40_22/0.55)]">
            ویلای رویایی شما، <span className="text-gold-bright">از اینجا آغاز می‌شود</span>
          </h1>
          <p className="mt-4 text-sm md:text-lg text-white/90 max-w-2xl mx-auto leading-8 [text-shadow:0_1px_10px_rgb(10_40_22/0.5)]">
            خرید، فروش، رهن و اجاره باغ، ویلا و باغ‌ویلا در ویلاسنتو؛ انتخابی مطمئن برای تصمیمی ارزشمند.
          </p>

          {/* two primary actions */}
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/new-listing"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-2xl bg-gold px-7 py-3.5 text-sm md:text-base font-black text-white shadow-lg hover:brightness-95 hover:-translate-y-0.5 transition-all"
            >
              <PlusCircle className="h-5 w-5" />
              ثبت آگهی رایگان
            </Link>
            <Link
              to="/search"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-2xl vs-glass px-7 py-3.5 text-sm md:text-base font-black text-white hover:bg-white/25 transition-colors"
            >
              <Search className="h-5 w-5" />
              جستجوی املاک
            </Link>
          </div>

          {/* smart search panel */}
          <div id="home-search" className="mt-8 max-w-4xl mx-auto">
            <SearchBox />
          </div>

          {/* quick categories — glass tiles over the photo */}
          <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 max-w-4xl mx-auto">
            {(data?.byType?.length ? data.byType : Object.keys(TYPE_META).map((t) => ({ type: t, count: 0 }))).slice(0, 6).map(({ type }) => {
              const meta = TYPE_META[type] ?? TYPE_META.VILLA;
              const Icon = meta.icon;
              return (
                <Link
                  key={type}
                  to={`/search?types=${type}`}
                  className="group flex flex-col items-center gap-1.5 rounded-2xl vs-glass p-3 text-white hover:bg-white/25 transition-all"
                  title={meta.desc}
                >
                  <span className="rounded-xl bg-white/15 text-gold-bright p-2.5 group-hover:bg-white group-hover:text-[var(--forest)] transition-colors">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="text-xs font-bold">{PROPERTY_TYPE_LABELS[type] ?? type}</span>
                  {data && <span className="text-[10px] text-white/75">{faNum(typeCount(type))} آگهی</span>}
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── top banner (CMS-managed — unchanged) ── */}
      {topBanner && (
        <section className="mx-auto max-w-7xl px-4 mt-4">
          <a href={topBanner.link ?? "#"} className="block rounded-2xl overflow-hidden border group relative h-28 md:h-40">
            <img src={topBanner.imageUrl} alt={topBanner.title} fetchPriority="high" decoding="async" className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform duration-500" />
            <span className="absolute bottom-3 right-3 rounded-lg bg-black/55 text-white text-xs px-3 py-1.5">{topBanner.title}</span>
          </a>
        </section>
      )}

      <div className="mx-auto max-w-7xl px-4 py-10 space-y-14">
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
              {data.mainRegions.map((r) => (
                <a
                  key={r.id}
                  href={`/region/${r.slug}`}
                  className="group relative overflow-hidden rounded-2xl border bg-card p-4 hover:border-gold/60 hover:shadow-md transition-all"
                >
                  <span className="absolute -left-6 -top-6 h-16 w-16 rounded-full bg-gold/10 group-hover:scale-150 transition-transform duration-500" aria-hidden />
                  <div className="relative">
                    <div className="flex items-center justify-between">
                      <h3 className="font-black text-sm">املاک {r.name}</h3>
                      <span className="text-[10px] font-bold text-muted-foreground rounded-full bg-muted px-2 py-0.5">{r.typeLabel}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1.5">
                      {r.count > 0 ? `${faNum(r.count)} آگهی فعال در این محدوده` : "آگهی‌های این محدوده به‌زودی"}
                    </p>
                    <span className="mt-2.5 inline-flex items-center gap-1 text-xs font-bold text-gold">
                      مشاهده آگهی‌ها <ArrowLeft className="h-3.5 w-3.5 group-hover:-translate-x-1 transition-transform" />
                    </span>
                  </div>
                </a>
              ))}
            </div>
          </section>
        )}

        {/* ── اقامتگاه‌ها (رزرو آنلاین، نقشه نشان، تقویم شمسی) ── */}
        <section className="rounded-3xl border border-gold/40 bg-gold-soft p-5 md:p-7">
          <div className="flex flex-col md:flex-row md:items-center gap-4 md:gap-6">
            <div className="flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="rounded-full bg-primary text-primary-foreground text-[10px] font-black px-2.5 py-1">جدید</span>
                <span className="rounded-full bg-gold text-white text-[10px] font-black px-2.5 py-1">رزرو آنلاین با تقویم شمسی</span>
              </div>
              <h2 className="text-lg md:text-xl font-black mt-2.5 leading-relaxed">اقامتگاه‌های قابل رزرو ویلاسنتو</h2>
              <p className="text-xs md:text-sm text-muted-foreground leading-7 mt-1.5 max-w-2xl">
                ویلا و باغ‌ویلا با قیمت واقعی هر شب، انتخاب تاریخ ورود/خروج با تقویم شمسی، انتخاب نفرات،
                نقشه نشان با مختصات تأییدشده و رزرو تضمینی — تجربه‌ای حرفه‌ای برای اجاره روزانه.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 shrink-0">
              <a href="/stay" className="rounded-xl bg-primary text-primary-foreground text-sm font-black px-5 py-3 text-center hover:opacity-90 transition-opacity">
                مشاهده همه اقامتگاه‌ها
              </a>
              <a href="/stay/mashhad" className="rounded-xl border bg-card text-sm font-black px-5 py-3 text-center hover:border-gold/60 transition-colors">
                اقامتگاه‌های مشهد
              </a>
            </div>
          </div>
        </section>

        {/* ── Featured ── */}
        <ListingRow
          title="املاک ویژه و پیشنهادی"
          icon={<Star className="h-5 w-5 text-gold" />}
          link="/search?featured=1"
          items={data?.featured}
          isLoading={isLoading}
        />

        {/* ── Latest ── */}
        <ListingRow
          title="جدیدترین آگهی‌ها"
          icon={<Newspaper className="h-5 w-5 text-primary" />}
          link="/search"
          items={data?.latest}
          isLoading={isLoading}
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
          isLoading={isLoading}
        />

        {/* ── quick transaction landings (internal linking) ── */}
        <section>
          <SectionTitle title="دسترسی سریع بر اساس نوع معامله" desc="صفحات تخصصی خرید، فروش، رهن و اجاره" />
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 mt-5">
            {[
              { label: "خرید ویلا", href: "/l/buy-villa" },
              { label: "فروش ویلا", href: "/l/sell-villa" },
              { label: "رهن و اجاره ویلا", href: "/l/rent-villa" },
              { label: "خرید باغ", href: "/l/buy-garden" },
              { label: "خرید خانه و آپارتمان", href: "/l/buy-house" },
              { label: "رهن و اجاره خانه", href: "/l/rent-house" },
              { label: "خرید زمین و کلنگی", href: "/l/buy-land" },
              { label: "ویلا شمال", href: "/l/villas-north" },
            ].map((x) => (
              <a key={x.href} href={x.href} className="group flex items-center justify-between rounded-xl border bg-card px-4 py-3 text-sm font-bold hover:border-gold/60 hover:text-gold transition-colors">
                {x.label}
                <ArrowLeft className="h-4 w-4 text-muted-foreground group-hover:text-gold transition-colors" />
              </a>
            ))}
          </div>
        </section>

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
          <SectionTitle title="خدمات ویلاسنتو" desc="چرا معامله در ویلاسنتو مطمئن‌تر است؟" />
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
            {isLoading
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

        {/* ── Stats — deep forest panel with gold numerals ── */}
        <section className="vs-stats rounded-3xl text-white p-8 md:p-10 shadow-lg">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
            {[
              { label: "آگهی فعال", value: data?.stats.listings },
              { label: "مشاور و کارشناس", value: data?.stats.agents },
              { label: "شهر تحت پوشش", value: data?.stats.cities },
              { label: "معامله موفق", value: data?.stats.deals },
            ].map((s) => (
              <div key={s.label}>
                <div className="text-2xl md:text-3xl font-black text-gold-bright">{s.value != null ? `${faNum(Number(s.value) > 1000 ? Number(s.value).toLocaleString("en-US") : s.value).replace(/,/g, "٬")}+` : "—"}</div>
                <div className="text-xs opacity-85 mt-1">{s.label}</div>
              </div>
            ))}
          </div>
        </section>

        {/* ── About (real content) ── */}
        <section className="max-w-4xl">
          <SectionTitle title="درباره ویلاسنتو" />
          <div className="text-sm leading-8 text-muted-foreground mt-4 space-y-3">
            <p>
              ویلاسنتو (VillaSento) پلتفرم آنلاین املاک تفریحی و مسکونی برای خرید و فروش، رهن کامل و رهن و اجاره باغ، ویلا، باغ‌ویلا، خانه ویلایی و آپارتمان است؛ با تمرکز تخصصی بر محدوده جاده سنتو (جاده قدیم قوچان)، رضویه، ناظریه، چهارفصل و روستاهای اطراف مشهد. هدف ما ساده‌تر و مطمئن‌تر کردن مسیر معامله ملک است؛ از جستجوی دقیق با فیلترهای قیمت، متراژ و امکانات تا تماس مستقیم با مالک یا مشاور و ثبت درخواست بازدید آنلاین.
            </p>
            <p>
              هر آگهی پیش از انتشار توسط کارشناسان بررسی می‌شود و مشخصات کلیدی مانند متراژ زمین و بنا، تعداد اتاق، سال ساخت و وضعیت سند به‌صورت استاندارد درج می‌شود. اگر مالک هستید، آگهی خود را رایگان ثبت کنید؛ اگر خریدار یا مستأجر هستید، از صفحات تخصصی <a className="text-primary hover:underline" href="/l/buy-villa">خرید ویلا</a>، <a className="text-primary hover:underline" href="/l/rent-villa">رهن و اجاره ویلا</a> و <a className="text-primary hover:underline" href="/l/buy-garden">خرید باغ</a> شروع کنید.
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
              کارشناسان ویلاسنتو برای خرید، فروش، رهن و اجاره همراه شما هستند — شنبه تا پنجشنبه ۹ تا ۱۸
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="lg" asChild>
              <a href={`tel:${(data?.site.supportPhone ?? "09356966365").replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)))}`}>
                <Phone className="h-4 w-4" /> {data?.site.supportPhone ? faNum(data.site.supportPhone) : "۰۹۳۵۶۹۶۶۳۶۵"}
              </a>
            </Button>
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
  const { data } = useQuery({
    queryKey: ["agents-home"],
    queryFn: () => api.get<{ items: { id: string; name: string; agencyName: string | null; bio: string | null; photoUrl: string | null; verified: boolean; listingsCount: number }[] }>("/api/agents"),
  });
  if (!data?.items.length) return null;
  return (
    <section>
      <SectionTitle title="مشاوران املاک ویلاسنتو" desc="با کارشناسان دارای پروانه فعال" icon={<Users className="h-5 w-5 text-primary" />} />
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
                <div className="text-[11px] text-primary font-bold mt-1.5 flex items-center gap-1">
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
