import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { db } from "@/lib/db";
import { citySlugToName } from "@/lib/placeSlug";
import { regionWithDescendantsIds } from "@/server/services/regions";
import { stayDetail, STAY_WHERE } from "@/server/services/stays";
import { parseStayUrl, type StayQueryState } from "@/lib/stayUrl";
import { StayResultsShell } from "@/views/StayResultsShell";
import { StayDetailShell } from "@/views/StayDetailShell";
import { breadcrumbJsonLd, serializeJsonLd, stayJsonLd } from "@/lib/seoJson";
import { MIN_INDEXABLE_LISTINGS } from "@/server/seoIndexability";

type Params = { params: Promise<{ ref: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

type StayRef =
  | { kind: "stay"; id: string }
  | { kind: "redirect"; slug: string }
  | { kind: "place"; place: { name: string; typeLabel: string; description: string; lat: number | null; lng: number | null }; scope: { cityId?: string; region?: string }; count: number };

/** حل مرجع /stay/{ref}: اقامتگاه (slug/id) → شهر (slug) → منطقه فعال (nameEn) */
async function resolveStayRef(ref: string): Promise<StayRef | null> {
  const decoded = (() => { try { return decodeURIComponent(ref); } catch { return ref; } })();

  // 1) اقامتگاه واقعی (قابل رزرو)
  const prop = await db.property.findFirst({
    where: { OR: [{ id: decoded }, { slug: decoded }] },
    select: { id: true, slug: true, basePrice: true, status: true },
  });
  if (prop) {
    if (prop.basePrice > 0) return { kind: "stay", id: prop.id };
    // آگهی املاک (غیرقابل رزرو) → مسیر قدیمی /property حفظ می‌شود
    if (prop.slug === decoded) return { kind: "redirect", slug: prop.slug };
    return null;
  }

  // 2) شهر (مثل mashhad)
  const cityName = citySlugToName(decoded);
  const city = await db.city.findFirst({
    where: { name: cityName },
    include: { province: { select: { name: true } } },
  });
  if (city) {
    const count = await db.property.count({ where: { ...STAY_WHERE, cityId: city.id } });
    return {
      kind: "place",
      place: {
        name: city.name,
        typeLabel: "شهر",
        description: `اجاره روزانه ویلا و باغ‌ویلا در ${city.name}، ${city.province?.name ?? ""}؛ مقصد، تاریخ ورود و خروج و تعداد مهمانان را انتخاب کنید و قیمت هر شب و امکانات اقامتگاه‌های قابل رزرو را ببینید.`,
        lat: null, lng: null,
      },
      scope: { cityId: city.id },
      count,
    };
  }

  // 3) منطقه فعال از سیستم Region (مثل santoo-road / razaviyeh / nazariyeh)
  const region = await db.region.findFirst({ where: { OR: [{ nameEn: decoded }, { id: decoded }], isActive: true } });
  if (region) {
    const ids = await regionWithDescendantsIds(region.nameEn);
    const count = ids.length ? await db.property.count({ where: { ...STAY_WHERE, regionId: { in: ids } } }) : 0;
    return {
      kind: "place",
      place: {
        name: region.name,
        typeLabel: region.type === "ROAD" ? "محور" : region.type === "VILLAGE" ? "روستا" : region.type === "CITY" ? "شهر" : "منطقه",
        description: region.description || `اقامتگاه‌های تأییدشده در محدوده ${region.name} با مختصات تأییدشده و رزرو آنلاین.`,
        lat: region.lat, lng: region.lng,
      },
      scope: { region: region.nameEn },
      count,
    };
  }

  return null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { ref } = await params;
  const resolved = await resolveStayRef(ref);
  if (!resolved) return { title: "اقامتگاه یافت نشد", robots: { index: false, follow: false } };

  if (resolved.kind === "redirect") {
    return { title: "آگهی املاک", robots: { index: false, follow: true } };
  }
  if (resolved.kind === "stay") {
    try {
      const d = await stayDetail(resolved.id, null, { countView: false });
      const canonical = `/stay/${encodeURIComponent(d.slug ?? d.id)}`;
      const title = { absolute: `${d.title} | رزرو آنلاین اقامتگاه در ${d.locationLabel} | ویلاسنتو` };
      const description = `اجاره روزانه ${d.typeLabel} «${d.title}» در ${d.locationLabel}؛ ظرفیت ${d.capacity} نفر، ${d.bedrooms} خواب، قیمت از شبی ${d.basePrice.toLocaleString("fa-IR")} تومان. تاریخ‌های آزاد و نرخ هر شب را در تقویم اقامتگاه بررسی کنید.`;
      return {
        title, description,
        alternates: { canonical },
        robots: { index: true, follow: true },
        openGraph: { title, description, url: canonical, type: "article", images: [{ url: d.images[0] ?? "/og-cover.png" }] },
      };
    } catch {
      return { title: "اقامتگاه یافت نشد", robots: { index: false, follow: false } };
    }
  }

  // صفحه مقصد (شهر/منطقه)
  const canonical = `/stay/${encodeURIComponent(ref)}`;
  const indexable = resolved.count >= MIN_INDEXABLE_LISTINGS;
  const title = { absolute: `اجاره روزانه ویلا در ${resolved.place.name} | رزرو باغ‌ویلا و اقامتگاه | ویلاسنتو` };
  const description = `اجاره روزانه ویلا و باغ‌ویلا در ${resolved.place.name}؛ ${resolved.count.toLocaleString("fa-IR")} اقامتگاه قابل رزرو با قیمت هر شب، تقویم شمسی ورود و خروج و فیلتر امکانات.`;
  return {
    title, description,
    alternates: { canonical },
    robots: { index: indexable, follow: true },
    openGraph: { title, description, url: canonical, type: "website" },
  };
}

export default async function StayRefPage({ params, searchParams }: Params) {
  const { ref } = await params;
  const sp = await searchParams;
  const resolved = await resolveStayRef(ref);
  if (!resolved) notFound();

  // آگهی املاک → مسیر اصلی املاک
  if (resolved.kind === "redirect") {
    permanentRedirect(`/property/${encodeURIComponent(resolved.slug)}`);
  }

  // ── صفحه اقامتگاه (سبک جاباما /stay/complex-457831) ──
  if (resolved.kind === "stay") {
    const d = await stayDetail(resolved.id, null, { countView: false });
    const canonicalPath = `/stay/${encodeURIComponent(d.slug ?? d.id)}`;
    const breadcrumb = breadcrumbJsonLd([
      { name: "خانه", path: "/" },
      { name: "اقامتگاه‌ها", path: "/stay" },
      ...(d.locationLabel && d.region?.nameEn ? [{ name: d.locationLabel, path: `/stay/${d.region.nameEn}` }] : []),
      { name: d.title, path: canonicalPath },
    ]);
    const jsonld = stayJsonLd({
      title: d.title, description: d.description, image: d.images[0] ?? null,
      city: d.city, province: d.province, lat: d.lat, lng: d.lng,
      basePrice: d.basePrice, ratingAvg: d.ratingAvg, reviewCount: d.reviewCount,
      code: d.code, slugOrId: d.slug ?? d.id, checkInTime: d.checkInTime, checkOutTime: d.checkOutTime,
    });
    return (
      <>
        <script id="vs-jsonld-stay-ssr" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonld) }} />
        <script id="vs-jsonld-stay-breadcrumb" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
        <StayDetailShell initialData={JSON.parse(JSON.stringify(d))} refSlug={d.region?.nameEn ?? null} />
      </>
    );
  }

  // ── صفحه نتایج مقصد (سبک جاباما city-mashhad) ──
  const spObj = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const val = Array.isArray(v) ? v[0] : v;
    if (val != null && val !== "") spObj.set(k, val);
  }
  const initialQuery: StayQueryState = parseStayUrl(spObj);
  const breadcrumb = breadcrumbJsonLd([
    { name: "خانه", path: "/" },
    { name: "اقامتگاه‌ها", path: "/stay" },
    { name: resolved.place.name, path: `/stay/${encodeURIComponent(ref)}` },
  ]);

  // پارامترهای دینامیک → noindex (جلوگیری از صفحه‌های بی‌پایان در نتایج گوگل)
  const hasDynamicParams = [...spObj.keys()].length > 0;

  return (
    <>
      <script id="vs-jsonld-stay-place-breadcrumb" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      {hasDynamicParams && <meta name="robots" content="noindex, follow" />}
      <StayResultsShell place={resolved.place} scope={resolved.scope} initialQuery={initialQuery} />
    </>
  );
}
