import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import Link from "next/link";
import { searchProperties, citySlugToName, cityNameToSlug, type PropertyCardData } from "@/server/services/properties";
import { resolveLegacyCityRef } from "@/server/services/cityLegacy";
import { db } from "@/lib/db";
import { PropertyCard } from "@/components/site/PropertyCard";
import { breadcrumbJsonLd, serializeJsonLd } from "@/lib/seoJson";
import { faNum, priceLine } from "@/lib/fa";
import { cityInventoryCount, MIN_INDEXABLE_LISTINGS } from "@/server/seoIndexability";

type Props = { params: Promise<{ slug: string }> };

export const revalidate = 300;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const name = citySlugToName(slug);
  const city = await db.city.findFirst({ where: { name }, include: { province: true } });
  if (!city) return { title: "شهر یافت نشد", robots: { index: false, follow: false } };
  const inventoryCount = await cityInventoryCount(city.id);

  const title = { absolute: `املاک ${city.name} | خرید، فروش، رهن و اجاره ${city.name} | ویلاسنتو` };
  const description = `فهرست آگهی‌های تأییدشده املاک ${city.name} در استان ${city.province.name}؛ خرید و فروش، رهن کامل و رهن و اجاره ویلا، باغ‌ویلا، خانه و آپارتمان با مشخصات کامل سند و تماس مستقیم با مالک یا مشاور.`;
  return {
    title,
    description,
    alternates: { canonical: `/city/${cityNameToSlug(city.name)}` },
    robots: { index: inventoryCount >= MIN_INDEXABLE_LISTINGS, follow: true },
    openGraph: { title, description, url: `/city/${cityNameToSlug(city.name)}`, type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function CityPage({ params }: Props) {
  const { slug } = await params;
  const name = citySlugToName(slug);
  const city = await db.city.findFirst({ where: { name }, include: { province: true } });
  if (!city) {
    // Legacy URL recovery: old city-{hash} slugs and raw city ids 308-redirect
    // to the canonical /city/{name-slug} when they match a real city. Unknown
    // refs keep the correct 404 (never a homepage redirect, never invented).
    const legacy = await resolveLegacyCityRef(slug);
    if (legacy) permanentRedirect(`/city/${encodeURIComponent(legacy)}`);
    notFound();
  }

  const [res, areas, topCities, relatedRegions, relatedArticles] = await Promise.all([
    searchProperties({ cityId: city.id, pageSize: 12, sort: "NEWEST" }),
    db.area.findMany({ where: { cityId: city.id }, orderBy: { sort: "asc" }, take: 20 }),
    db.city.findMany({
      where: { properties: { some: { status: "PUBLISHED" } }, id: { not: city.id } },
      select: { name: true },
      take: 11,
    }),
    // Real Region scopes of this city's published listings (Local SEO internal
    // linking): verified, active regions that actually hold inventory here.
    db.region.findMany({
      where: {
        isActive: true,
        geoStatus: "VERIFIED",
        properties: { some: { status: "PUBLISHED", cityId: city.id } },
      },
      select: { name: true, nameEn: true, _count: { select: { properties: { where: { status: "PUBLISHED", cityId: city.id } } } } },
      orderBy: { name: "asc" },
      take: 12,
    }),
    // مطالب مرتبط بلاگ: اول مقاله‌های تگ‌شده با نام شهر، بعد مقاله‌های جدید
    db.article.findMany({
      where: { isPublished: true, tags: { contains: city.name } },
      select: { id: true, title: true, slug: true, coverUrl: true },
      orderBy: { publishedAt: "desc" },
      take: 3,
    })
      .then((found) => found.length >= 3
        ? found
        : db.article.findMany({
            where: { isPublished: true, id: { notIn: found.map((f) => f.id) } },
            select: { id: true, title: true, slug: true, coverUrl: true },
            orderBy: { publishedAt: "desc" },
            take: 3 - found.length,
          }).then((fill) => [...found, ...fill]))
      .catch(() => [] as Array<{ id: string; title: string; slug: string; coverUrl: string | null }>),
  ]);

  const breadcrumb = breadcrumbJsonLd([
    { name: "خانه", path: "/" },
    { name: `املاک ${city.name}`, path: `/city/${cityNameToSlug(city.name)}` },
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <script
        id="vs-jsonld-breadcrumb-ssr"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />

      <nav className="text-xs text-muted-foreground flex items-center gap-1 mb-4" aria-label="مسیر">
        <Link href="/" className="hover:text-primary">خانه</Link>
        <span>/</span>
        <Link href="/#/search" className="hover:text-primary">املاک</Link>
        <span>/</span>
        <span className="text-foreground">املاک {city.name}</span>
      </nav>

      <header className="max-w-3xl">
        <h1 className="text-2xl md:text-3xl font-black leading-relaxed">
          املاک {city.name}؛ خرید، فروش، رهن و اجاره
        </h1>
        <p className="text-sm leading-8 text-muted-foreground mt-4">
          فهرست آگهی‌های تأییدشده املاک {city.name} در استان {city.province.name}؛ {faNum(res.total)} آگهی فعال
          شامل ویلا، باغ‌ویلا، خانه و آپارتمان برای خرید و فروش، رهن کامل و رهن و اجاره. در هر آگهی متراژ، اتاق خواب،
          وضعیت سند و قیمت دقیق درج شده است و ارتباط با مالک یا مشاور بدون واسطه انجام می‌شود.
        </p>
      </header>

      <div className="flex flex-wrap gap-2 mt-6">
        <a href={`/#/search?cityId=${city.id}`} className="rounded-xl bg-primary text-primary-foreground text-sm font-bold px-4 py-2.5 hover:opacity-90 transition-opacity">
          جستجوی پیشرفته در {city.name}
        </a>
        <a href="/#/new-listing" className="rounded-xl border text-sm font-bold px-4 py-2.5 hover:border-primary/40 transition-colors">
          ثبت آگهی در {city.name}
        </a>
      </div>

      {/* verified Region scopes with real inventory in this city (SEO internal linking) */}
      {relatedRegions.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-black mb-3">محدوده‌های فعال املاک {city.name}</h2>
          <div className="flex flex-wrap gap-2">
            {relatedRegions.map((r) => (
              <Link key={r.nameEn} href={`/region/${r.nameEn}`}
                className="rounded-full border px-3.5 py-1.5 text-xs font-bold text-muted-foreground hover:text-primary hover:border-primary/40 transition-colors">
                املاک {r.name}
                {r._count.properties > 0 && <span className="opacity-60"> ({faNum(r._count.properties)})</span>}
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* areas (internal linking) */}
      {areas.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-black mb-3">مناطق {city.name}</h2>
          <div className="flex flex-wrap gap-2">
            {areas.map((a) => (
              <a key={a.id} href={`/#/search?cityId=${city.id}&areaId=${a.id}`}
                className="rounded-full border px-3.5 py-1.5 text-xs font-bold text-muted-foreground hover:text-primary hover:border-primary/40 transition-colors">
                املاک {a.name}
              </a>
            ))}
          </div>
        </section>
      )}

      {/* listings */}
      <section className="mt-10">
        <h2 className="text-lg font-black mb-4">جدیدترین آگهی‌های {city.name}</h2>
        {res.items.length === 0 ? (
          <div className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">
            در حال حاضر آگهی فعالی برای {city.name} ثبت نشده است.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 mt-4">
            {res.items.map((p) => <PropertyCard key={p.id} p={JSON.parse(JSON.stringify(p))} />)}
          </div>
        )}
      </section>

      {/* price overview */}
      {res.items.length > 0 && (
        <section className="mt-10 rounded-2xl border bg-card p-5">
          <h2 className="text-sm font-black mb-3">نمای کلی قیمت‌ها در {city.name}</h2>
          <div className="grid sm:grid-cols-2 gap-3 text-sm">
            {res.items.slice(0, 4).map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3.5 py-2.5">
                <span className="text-xs text-muted-foreground truncate">{p.typeLabel} — {p.area ?? p.city}</span>
                <span className="font-bold text-primary text-xs shrink-0">{priceLine(p.transactionType, p.salePrice, p.rahnAmount, p.rentAmount)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* other cities (internal linking) */}
      {topCities.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm font-black mb-3">املاک در شهرهای دیگر</h2>
          <div className="flex flex-wrap gap-2">
            {topCities.map((c) => (
              <Link key={c.name} href={`/city/${cityNameToSlug(c.name)}`}
                className="rounded-full border px-3.5 py-1.5 text-xs font-bold text-muted-foreground hover:text-primary hover:border-primary/40 transition-colors">
                املاک {c.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* مطالب مرتبط بلاگ (internal linking به مقالات شهر) */}
      {relatedArticles.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm font-black mb-3">مطالب مرتبط در بلاگ ویلاسنتو</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 mt-4">
            {relatedArticles.map((a) => (
              <Link key={a.slug} href={"/article/" + encodeURIComponent(a.slug)}
                className="group overflow-hidden rounded-2xl border bg-card transition-all hover:border-primary/30 hover:shadow-sm">
                {a.coverUrl && (
                  <img src={a.coverUrl} alt={a.title} loading="lazy" className="aspect-[16/9] w-full object-cover" />
                )}
                <div className="p-3">
                  <div className="text-xs font-bold leading-6 line-clamp-2 group-hover:text-primary transition-colors">{a.title}</div>
                </div>
              </Link>
            ))}
          </div>
          <Link href="/articles" className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline">
            همه مقالات بلاگ
          </Link>
        </section>
      )}
    </div>
  );
}
